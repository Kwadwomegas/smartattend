<?php
// ============================================================
// SmartAttend — Web Push sender (no external library)
// ------------------------------------------------------------
// Sends browser notifications to subscriptions saved in
// push_subscriptions. Three standards, all done with OpenSSL:
//   • RFC 8030  the HTTP POST to the browser's push service
//   • RFC 8292  VAPID: an ES256-signed JWT proving the push is ours
//   • RFC 8291  aes128gcm: the payload is encrypted for that one
//               browser, so the push service can't read it
// Push is a no-op when the VAPID keys are not configured.
// ============================================================

class WebPush {

    /** Dead subscriptions are dropped after this many failed sends in a row. */
    private const MAX_FAILURES = 5;

    /** DER header of a P-256 SubjectPublicKeyInfo; append the 65-byte point. */
    private const P256_SPKI_PREFIX = '3059301306072a8648ce3d020106082a8648ce3d030107034200';

    private static array $jwtCache = [];

    public static function enabled(): bool {
        return VAPID_PUBLIC_KEY !== '' && VAPID_PRIVATE_KEY_PEM !== '';
    }

    /**
     * Push to every browser this user turned alerts on in.
     * $payload is JSON-encoded for the service worker (title, body, url, tag…).
     * $ttl: seconds the push service may hold it while the phone is offline.
     * Returns the number of browsers that accepted it.
     */
    public static function toUser(int $userId, array $payload, int $ttl = 900): int {
        if (!self::enabled()) return 0;
        $subs = Database::fetchAll('SELECT * FROM push_subscriptions WHERE user_id = ?', [$userId]);
        $delivered = 0;
        foreach ($subs as $sub) {
            $status = self::send($sub, $payload, $ttl);
            if ($status >= 200 && $status < 300) {
                $delivered++;
                Database::update('push_subscriptions',
                    ['last_success_at' => date('Y-m-d H:i:s'), 'failures' => 0], 'id = ?', [$sub['id']]);
            } elseif ($status === 404 || $status === 410) {
                // The browser unsubscribed or the user cleared site data: gone for good.
                Database::query('DELETE FROM push_subscriptions WHERE id = ?', [$sub['id']]);
            } elseif ((int)$sub['failures'] + 1 >= self::MAX_FAILURES) {
                Database::query('DELETE FROM push_subscriptions WHERE id = ?', [$sub['id']]);
            } else {
                Database::query('UPDATE push_subscriptions SET failures = failures + 1 WHERE id = ?', [$sub['id']]);
            }
        }
        return $delivered;
    }

    /** One encrypted push to one subscription. Returns the HTTP status (0 = not sent). */
    public static function send(array $sub, array $payload, int $ttl = 900): int {
        $body = self::encrypt(
            json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            self::b64d($sub['p256dh']),
            self::b64d($sub['auth'])
        );
        if ($body === null) return 0;

        $endpoint = (string)$sub['endpoint'];
        $u = parse_url($endpoint);
        if (empty($u['scheme']) || $u['scheme'] !== 'https' || empty($u['host'])) return 0;
        $aud = 'https://' . $u['host'] . (isset($u['port']) ? ':' . $u['port'] : '');

        $ch = curl_init($endpoint);
        curl_setopt_array($ch, [
            CURLOPT_POST           => true,
            CURLOPT_POSTFIELDS     => $body,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_TIMEOUT        => 10,
            CURLOPT_HTTPHEADER     => [
                'Content-Type: application/octet-stream',
                'Content-Encoding: aes128gcm',
                'TTL: ' . max(0, $ttl),
                'Urgency: high',
                'Authorization: vapid t=' . self::vapidJwt($aud) . ', k=' . VAPID_PUBLIC_KEY,
            ],
        ]);
        $resp   = curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        if ($resp === false) {
            error_log('[WebPush] ' . $u['host'] . ': ' . curl_error($ch));
        } elseif ($status >= 400 && $status !== 404 && $status !== 410) {
            error_log("[WebPush] {$u['host']} answered $status: " . substr((string)$resp, 0, 200));
        }
        curl_close($ch);
        return $status;
    }

    // ── RFC 8291: encrypt the payload for one browser ────────────────────────
    public static function encrypt(string $plain, string $uaPublic, string $authSecret): ?string {
        if (strlen($uaPublic) !== 65 || $uaPublic[0] !== "\x04" || strlen($authSecret) !== 16) return null;

        // Fresh key pair per message (the "application server" key).
        $as = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC] + self::cnf());
        if (!$as) return null;
        $asPublic = self::rawPublic($as);

        $peer = openssl_pkey_get_public(self::pemFromRaw($uaPublic));
        if (!$peer) return null;
        $ecdh = openssl_pkey_derive($peer, $as, 32);
        if ($ecdh === false || strlen($ecdh) !== 32) return null;

        // IKM = HKDF(salt = auth secret, ikm = ECDH secret, info = "WebPush: info\0" ‖ ua ‖ as)
        $ikm   = hash_hkdf('sha256', $ecdh, 32, "WebPush: info\0" . $uaPublic . $asPublic, $authSecret);
        $salt  = random_bytes(16);
        $cek   = hash_hkdf('sha256', $ikm, 16, "Content-Encoding: aes128gcm\0", $salt);
        $nonce = hash_hkdf('sha256', $ikm, 12, "Content-Encoding: nonce\0", $salt);

        // Single record: plaintext ‖ 0x02 (last-record delimiter), no padding.
        $tag = '';
        $ct  = openssl_encrypt($plain . "\x02", 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, $tag, '', 16);
        if ($ct === false) return null;

        // Header: salt(16) ‖ record size(4) ‖ key id length(1) ‖ key id (= as public, 65)
        return $salt . pack('N', 4096) . chr(65) . $asPublic . $ct . $tag;
    }

    // ── RFC 8292: VAPID token, valid 12 h, cached per push service ───────────
    private static function vapidJwt(string $aud): string {
        $hit = self::$jwtCache[$aud] ?? null;
        if ($hit && $hit['exp'] > time() + 600) return $hit['jwt'];

        $exp    = time() + 12 * 3600;
        $header = self::b64(json_encode(['typ' => 'JWT', 'alg' => 'ES256']));
        $claims = self::b64(json_encode(['aud' => $aud, 'exp' => $exp, 'sub' => VAPID_SUBJECT], JSON_UNESCAPED_SLASHES));
        $input  = "$header.$claims";
        openssl_sign($input, $der, VAPID_PRIVATE_KEY_PEM, OPENSSL_ALGO_SHA256);
        $jwt = $input . '.' . self::b64(self::derToRaw((string)$der));

        self::$jwtCache[$aud] = ['jwt' => $jwt, 'exp' => $exp];
        return $jwt;
    }

    /** OpenSSL returns ECDSA signatures as DER; JWT wants raw r ‖ s (32 + 32). */
    private static function derToRaw(string $der): string {
        $pos = 2;                                   // skip SEQUENCE tag + length
        $out = '';
        for ($i = 0; $i < 2; $i++) {                // r, then s
            $len = ord($der[$pos + 1]);
            $int = substr($der, $pos + 2, $len);
            $out .= str_pad(ltrim($int, "\0"), 32, "\0", STR_PAD_LEFT);
            $pos += 2 + $len;
        }
        return $out;
    }

    private static function rawPublic($key): string {
        $d = openssl_pkey_get_details($key)['ec'];
        return "\x04" . str_pad($d['x'], 32, "\0", STR_PAD_LEFT) . str_pad($d['y'], 32, "\0", STR_PAD_LEFT);
    }

    private static function pemFromRaw(string $raw): string {
        $der = hex2bin(self::P256_SPKI_PREFIX) . $raw;
        return "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($der), 64, "\n") . "-----END PUBLIC KEY-----\n";
    }

    /** XAMPP's PHP can't find openssl.cnf by itself, and key generation needs it. */
    private static function cnf(): array {
        foreach ([getenv('OPENSSL_CONF') ?: '', 'C:/xampp/php/extras/ssl/openssl.cnf', 'C:/xampp/apache/conf/openssl.cnf'] as $f) {
            if ($f !== '' && is_readable($f)) return ['config' => $f];
        }
        return [];
    }

    public static function b64(string $s): string { return rtrim(strtr(base64_encode($s), '+/', '-_'), '='); }
    public static function b64d(string $s): string { return (string)base64_decode(strtr($s, '-_', '+/')); }
}
