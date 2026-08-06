<?php
// ============================================================
// SmartAttend — JWT Helper (no external dependency)
// ============================================================

class JWT {

    public static function encode(array $payload): string {
        $header  = self::base64url(json_encode(['typ' => 'JWT', 'alg' => JWT_ALGORITHM]));
        $payload = self::base64url(json_encode($payload));
        $sig     = self::base64url(hash_hmac('sha256', "$header.$payload", JWT_SECRET, true));
        return "$header.$payload.$sig";
    }

    public static function decode(string $token): ?array {
        $parts = explode('.', $token);
        if (count($parts) !== 3) return null;

        [$header, $payload, $sig] = $parts;

        // FIX #8: verify the alg header matches what we expect before trusting
        // the signature. Prevents alg-confusion attacks if new key types are added later.
        $headerData = json_decode(self::base64urldecode($header), true);
        if (!is_array($headerData)) return null;
        if (($headerData['alg'] ?? '') !== JWT_ALGORITHM) return null;
        if (($headerData['typ'] ?? '') !== 'JWT') return null;

        $expected = self::base64url(hash_hmac('sha256', "$header.$payload", JWT_SECRET, true));
        if (!hash_equals($expected, $sig)) return null;

        $data = json_decode(self::base64urldecode($payload), true);
        if (!$data) return null;

        if (isset($data['exp']) && $data['exp'] < time()) return null;

        return $data;
    }

    public static function generateAccessToken(array $user): string {
        return self::encode([
            'iss'   => APP_NAME,
            'iat'   => time(),
            'exp'   => time() + JWT_EXPIRY,
            'sub'   => $user['uuid'],
            'uid'   => $user['id'],
            'org'   => $user['organization_id'],
            'role'  => $user['role'],
        ]);
    }

    public static function generateRefreshToken(): string {
        return bin2hex(random_bytes(64));
    }

    private static function base64url(string $data): string {
        return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
    }

    private static function base64urldecode(string $data): string {
        return base64_decode(strtr($data, '-_', '+/') . str_repeat('=', 3 - (3 + strlen($data)) % 4));
    }
}
