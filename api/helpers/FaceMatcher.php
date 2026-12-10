<?php
// ============================================================
// SmartAttend — Server-side face recognition (ArcFace)
// ------------------------------------------------------------
// Every decision is made HERE, from the photos themselves:
//   phone/browser → sends photos → PHP → face-service /embed (ArcFace,
//   on this server) → 512-D embeddings → compared with the employee's
//   stored template.
// The client never sends "face numbers" or a match score that we trust,
// so a forged scan needs a real photo of the right person — and a photo
// that was used before, or that shows a colleague, is refused.
//
// Similarity is cosine (−1…1). Measured on this workforce's real check-in
// photos (2026-12-09): same person 0.5–1.0, different people −0.2–0.3.
// FACE_CONFIDENCE_THRESHOLD (config/app.php) sits in that gap.
// ============================================================

class FaceMatcher {

    public const DIM   = 512;
    public const MODEL = 'arcface_r50';

    /** ≥ this vs an earlier accepted scan = the same picture sent again (lightly
     *  re-saved copies score 0.96–0.99) → refused and reported to HR. */
    private const RESEND_SIMILARITY = 0.985;
    /** ≥ this = too close to an earlier scan to be a new photo (new photos of the
     *  same person measured ≤ 0.92) → refused and asked to rescan, not reported:
     *  a genuine user holding the exact same pose twice just scans again. */
    private const RESEND_SUSPECT = 0.95;
    /** How far back to look for a re-sent scan. */
    private const RESEND_LOOKBACK_DAYS = 90;
    /** A colleague must beat the claimed employee by this margin to be called the real owner. */
    private const OTHER_MARGIN = 0.05;
    /** Extra photos per scan (on top of face_photo) the server will check. */
    private const MAX_FRAMES = 2;

    // ── Vectors ────────────────────────────────────────────────────────

    public static function cosine(array $a, array $b): float {
        $s = 0.0;
        for ($i = 0; $i < self::DIM; $i++) $s += $a[$i] * $b[$i];
        return $s;
    }

    public static function isEmbedding($e): bool {
        if (!is_array($e) || count($e) !== self::DIM) return false;
        foreach ($e as $v) if (!is_numeric($v) || !is_finite((float)$v)) return false;
        return true;
    }

    private static function normalise(array $v): array {
        $n = sqrt(array_sum(array_map(fn($x) => $x * $x, $v))) ?: 1.0;
        return array_map(fn($x) => $x / $n, $v);
    }

    /** The employee's stored template, or null when not registered with ArcFace. */
    public static function template(int $employeeId, int $orgId): ?array {
        $r = Database::fetchOne('SELECT face_embedding FROM employees WHERE id = ? AND organization_id = ? AND face_registered = 1',
            [$employeeId, $orgId]);
        $e = $r ? json_decode((string)$r['face_embedding'], true) : null;
        return self::isEmbedding($e) ? array_map('floatval', $e) : null;
    }

    // ── Face service ───────────────────────────────────────────────────

    /**
     * Send photos to face-service /embed. Returns one entry per photo:
     * ['faces' => int, 'embedding' => ?float[]], or null when the service is down.
     */
    public static function embedPhotos(array $photos): ?array {
        $key = self::faceServiceKey();
        if ($key === '' || !function_exists('curl_init')) return null;
        $ch = curl_init(rtrim(FACE_SERVICE_URL, '/') . '/embed');
        curl_setopt_array($ch, [
            CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 2, CURLOPT_TIMEOUT => 20,
            CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'X-Face-Service-Key: ' . $key],
            CURLOPT_POSTFIELDS => json_encode(['images' => array_values($photos)]),
        ]);
        $raw  = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        $j = is_string($raw) ? json_decode($raw, true) : null;
        if ($code !== 200 || !is_array($j) || empty($j['success']) || !is_array($j['results'] ?? null)) {
            error_log("[FaceMatcher] face service unavailable (HTTP $code)");
            return null;
        }
        return array_map(fn($r) => [
            'faces'     => (int)($r['faces'] ?? 0),
            'embedding' => self::isEmbedding($r['embedding'] ?? null) ? array_map('floatval', $r['embedding']) : null,
        ], $j['results']);
    }

    private static function faceServiceKey(): string {
        $k = getenv('FACE_SERVICE_KEY');
        if ($k) return $k;
        $env = dirname(__DIR__, 2) . '/face-service/.env';
        if (is_readable($env) && preg_match('/^FACE_SERVICE_KEY=(\S+)/m', (string)file_get_contents($env), $m)) return $m[1];
        return '';
    }

    private static function photoSha(string $photo): ?string {
        $bin = base64_decode(preg_replace('/^data:image\/\w+;base64,/', '', $photo), true);
        return ($bin === false || $bin === '') ? null : hash('sha256', $bin);
    }

    /** Collect face_photo + face_frames from a request body into a clean list (photo first). */
    public static function photosFrom(array $body): array {
        $out = [];
        if (is_string($body['face_photo'] ?? null) && $body['face_photo'] !== '') $out[] = $body['face_photo'];
        foreach (array_slice(is_array($body['face_frames'] ?? null) ? $body['face_frames'] : [], 0, self::MAX_FRAMES) as $f) {
            if (is_string($f) && $f !== '') $out[] = $f;
        }
        return $out;
    }

    // ── Clock-in / clock-out / presence check ──────────────────────────

    /**
     * Returns ['ok' => bool, 'similarity' => ?float, 'embedding' => ?float[],
     *          'http' => int, 'code' => ?string, 'error' => ?string,
     *          'fraud' => bool, 'flags' => string[], 'photo_sha256' => ?string]
     * 'fraud' = true means the scan looks like an attempt to cheat (HR is told),
     * as opposed to an honest miss (bad lighting, wrong angle).
     */
    public static function assess(int $employeeId, int $orgId, array $photos): array {
        $out = ['ok' => false, 'similarity' => null, 'embedding' => null, 'http' => 422,
                'code' => null, 'error' => null, 'fraud' => false, 'flags' => [], 'photo_sha256' => null];
        $fail = function (string $code, string $msg, int $http = 422, bool $fraud = false) use (&$out) {
            return array_merge($out, ['code' => $code, 'error' => $msg, 'http' => $http, 'fraud' => $fraud]);
        };

        $template = self::template($employeeId, $orgId);
        if (!$template) {
            return $fail('FACE_REENROL', 'Your face needs to be registered (again) for the new face check. Please ask HR to register your face.', 409);
        }
        if (!$photos) return $fail('FACE_INVALID', 'A face photo is required.');

        // 1. The exact same photo as any earlier scan or registration in this organisation.
        $out['photo_sha256'] = self::photoSha($photos[0]);
        if ($out['photo_sha256'] === null) return $fail('FACE_INVALID', 'The face photo could not be read. Please scan again.');
        if (Database::fetchOne('SELECT id FROM face_verifications WHERE organization_id = ? AND photo_sha256 = ? LIMIT 1',
                [$orgId, $out['photo_sha256']])) {
            return $fail('FACE_REUSED', 'Face scan rejected — this photo was already used. Please scan your face again.', 422, true);
        }

        // 2. Find and read the face in every photo, on this server.
        $res = self::embedPhotos($photos);
        if ($res === null) return $fail('FACE_SERVICE_DOWN', 'Face verification is temporarily unavailable. Please try again in a minute.', 503);
        foreach ($res as $r) {
            if ($r['faces'] === 0) return $fail('FACE_PHOTO_NO_FACE', 'No face found. Look straight at the camera in good light and try again.');
            if ($r['faces'] > 1)   return $fail('FACE_PHOTO_MULTI', 'More than one face in view. Only you should be in front of the camera.');
            if (!$r['embedding'])  return $fail('FACE_INVALID', 'The face photo could not be read. Please scan again.');
        }
        $live = $res[0]['embedding'];
        $out['embedding'] = $live;

        // 3. Every photo must be this employee. (Frames showing different people = a swap.)
        $sim = min(array_map(fn($r) => self::cosine($r['embedding'], $template), $res));
        $out['similarity'] = round($sim, 4);
        $other = self::bestOtherMatch($orgId, $live, $employeeId);
        if ($sim < FACE_CONFIDENCE_THRESHOLD) {
            // Before calling it an honest miss: is it a colleague's face?
            if ($other && $other['similarity'] >= FACE_CONFIDENCE_THRESHOLD) {
                return array_merge($fail('FACE_OTHER_PERSON',
                    'Face verification failed — this face does not belong to this account.', 403, true), ['other' => $other]);
            }
            return $fail('FACE_NO_MATCH', 'Face not recognised (' . max(0, round($sim * 100)) .
                '% match). Face the camera in good light and try again.', 400);
        }

        // 4. A colleague's face matches clearly better → it is the colleague.
        if ($other && $other['similarity'] >= FACE_CONFIDENCE_THRESHOLD && $other['similarity'] >= $sim + self::OTHER_MARGIN) {
            return array_merge($fail('FACE_OTHER_PERSON',
                'Face verification failed — this face does not belong to this account.', 403, true), ['other' => $other]);
        }
        if ($other && $other['similarity'] >= FACE_CONFIDENCE_THRESHOLD) {
            $out['flags'][] = "Face is also close to {$other['name']} (" . round($other['similarity'] * 100) . '%)';
        }

        // 5. The same picture sent again (resized or re-compressed, so the hash differs).
        $recent = Database::fetchAll(
            'SELECT descriptor FROM face_verifications
             WHERE employee_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL ' . self::RESEND_LOOKBACK_DAYS . ' DAY)
             ORDER BY id DESC LIMIT 300', [$employeeId]);
        $closest = 0.0;
        foreach ($recent as $r) {
            $prev = json_decode($r['descriptor'], true);
            if (self::isEmbedding($prev)) $closest = max($closest, self::cosine($live, array_map('floatval', $prev)));
        }
        if ($closest >= self::RESEND_SUSPECT) {
            return $fail('FACE_REUSED', 'Face scan rejected — it looks like an earlier photo. Please scan your face again.',
                422, $closest >= self::RESEND_SIMILARITY);
        }

        $out['ok'] = true;
        $out['http'] = 200;
        return $out;
    }

    /** Store an accepted scan so it can never be replayed. */
    public static function remember(int $orgId, int $employeeId, ?int $logId, string $kind, array $assessment, ?string $clientId): void {
        if (empty($assessment['embedding'])) return;
        try {
            Database::insert('face_verifications', [
                'organization_id'   => $orgId,
                'employee_id'       => $employeeId,
                'attendance_log_id' => $logId,
                'kind'              => $kind,
                'descriptor'        => json_encode($assessment['embedding']),
                'photo_sha256'      => $assessment['photo_sha256'] ?? null,
                'similarity'        => $assessment['similarity'] ?? null,
                'client_id'         => $clientId,
            ]);
        } catch (\Throwable $e) {
            error_log('[FaceMatcher] remember failed: ' . $e->getMessage());
        }
    }

    /** Closest OTHER active registered employee to this face (null if none registered). */
    public static function bestOtherMatch(int $orgId, array $live, int $excludeEmployeeId): ?array {
        $rows = Database::fetchAll(
            "SELECT id, first_name, last_name, face_embedding FROM employees
             WHERE organization_id = ? AND is_active = 1 AND face_registered = 1
               AND face_embedding IS NOT NULL AND id != ?", [$orgId, $excludeEmployeeId]);
        $best = null;
        foreach ($rows as $r) {
            $e = json_decode($r['face_embedding'], true);
            if (!self::isEmbedding($e)) continue;
            $s = self::cosine($live, array_map('floatval', $e));
            if (!$best || $s > $best['similarity']) {
                $best = ['employee_id' => (int)$r['id'], 'name' => trim($r['first_name'] . ' ' . $r['last_name']), 'similarity' => round($s, 4)];
            }
        }
        return $best;
    }

    // ── Registration ───────────────────────────────────────────────────

    /**
     * Build a template from 1–6 registration photos.
     * Returns ['ok', 'embedding', 'http', 'error', 'duplicate' => ?['employee_id','name','similarity'], 'shas']
     * Refuses photos without exactly one face, photos that are not all the same
     * person, and a face that is already registered to another employee
     * (one person holding several accounts).
     */
    public static function enrol(int $employeeId, int $orgId, array $photos): array {
        $fail = fn(string $msg, int $http = 422, $dup = null) => ['ok' => false, 'embedding' => null, 'http' => $http, 'error' => $msg, 'duplicate' => $dup, 'shas' => []];
        $photos = array_slice(array_values(array_filter($photos, fn($p) => is_string($p) && $p !== '')), 0, 6);
        if (!$photos) return $fail('At least one face photo is required.', 400);

        $res = self::embedPhotos($photos);
        if ($res === null) return $fail('Face registration is temporarily unavailable. Please try again in a minute.', 503);
        foreach ($res as $i => $r) {
            if ($r['faces'] === 0) return $fail('No face found in photo ' . ($i + 1) . '. Face the camera in good light and try again.');
            if ($r['faces'] > 1)   return $fail('More than one face in photo ' . ($i + 1) . '. Only the employee should be in view.');
            if (!$r['embedding'])  return $fail('Photo ' . ($i + 1) . ' could not be read.');
        }
        $embs = array_column($res, 'embedding');
        $mean = self::normalise(array_map(fn($k) => array_sum(array_column($embs, $k)) / count($embs), range(0, self::DIM - 1)));
        foreach ($embs as $e) {
            if (self::cosine($e, $mean) < FACE_CONFIDENCE_THRESHOLD) {
                return $fail('The photos do not all show the same person. Please capture again with only the employee in view.');
            }
        }
        $dup = self::bestOtherMatch($orgId, $mean, $employeeId);
        if ($dup && $dup['similarity'] >= FACE_CONFIDENCE_THRESHOLD) {
            return $fail("This face is already registered to {$dup['name']}. One person cannot be registered on two accounts.", 409, $dup);
        }
        return ['ok' => true, 'embedding' => array_map(fn($x) => round($x, 6), $mean), 'http' => 200, 'error' => null,
                'duplicate' => null, 'shas' => array_values(array_filter(array_map([self::class, 'photoSha'], $photos)))];
    }

    /** Save a template from enrol() and remember the registration photos so they can't be replayed. */
    public static function saveTemplate(int $employeeId, int $orgId, array $enrolled, ?string $photoPath): void {
        Database::update('employees', [
            'face_embedding'   => json_encode($enrolled['embedding']),
            'face_model'       => self::MODEL,
            'face_enrolled_at' => date('Y-m-d H:i:s'),
            'face_registered'  => 1,
        ] + ($photoPath !== null ? ['face_data' => $photoPath] : []), 'id = ? AND organization_id = ?', [$employeeId, $orgId]);
        foreach ($enrolled['shas'] as $sha) {
            try {
                Database::insert('face_verifications', [
                    'organization_id' => $orgId, 'employee_id' => $employeeId, 'kind' => 'enrol',
                    'descriptor' => '[]', 'photo_sha256' => $sha,
                ]);
            } catch (\Throwable $e) {
                error_log('[FaceMatcher] enrol sha save failed: ' . $e->getMessage());
            }
        }
    }
}
