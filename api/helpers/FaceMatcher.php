<?php
// ============================================================
// SmartAttend — Server-Side Face Descriptor Matcher
// ------------------------------------------------------------
// The browser (face-recognition.js) runs its own euclidean-distance
// comparison for a fast, responsive UI — but a client is never a
// trustworthy source of truth for "did this face match." Anyone with
// a valid JWT could otherwise call /attendance/check-in directly with
// a fabricated face_confidence and skip the camera entirely.
//
// This class re-runs the same comparison server-side against the
// stored 128-D descriptor, so acceptance is always based on what the
// server itself computed — never on a client-reported number alone.
// ============================================================

class FaceMatcher {

    private const DESCRIPTOR_LEN = 128;

    /** Euclidean distance between two 128-D descriptors. */
    public static function euclideanDistance(array $a, array $b): float {
        $sum = 0.0;
        $n   = min(count($a), count($b));
        for ($i = 0; $i < $n; $i++) {
            $d = (float)$a[$i] - (float)$b[$i];
            $sum += $d * $d;
        }
        return sqrt($sum);
    }

    /** 0-1 similarity derived from distance (mirrors the client's _compare()). */
    public static function similarity(array $a, array $b): float {
        return max(0.0, min(1.0, 1 - self::euclideanDistance($a, $b)));
    }

    public static function isValidDescriptor($descriptor): bool {
        if (!is_array($descriptor) || count($descriptor) !== self::DESCRIPTOR_LEN) return false;
        foreach ($descriptor as $v) {
            if (!is_numeric($v) || !is_finite((float)$v)) return false;
        }
        return true;
    }

    /**
     * Verify a freshly-captured descriptor against the employee's stored
     * template. This is the server's OWN computation — the authoritative
     * result, regardless of what similarity value the client also sent.
     *
     * Returns ['ok' => bool, 'similarity' => float, 'error' => ?string].
     */
    public static function verify(int $employeeId, int $orgId, $clientDescriptor): array {
        if (!self::isValidDescriptor($clientDescriptor)) {
            return ['ok' => false, 'similarity' => 0.0,
                     'error' => 'face_descriptor must be an array of exactly 128 finite numbers'];
        }

        $emp = Database::fetchOne(
            'SELECT face_descriptor, face_registered FROM employees WHERE id = ? AND organization_id = ?',
            [$employeeId, $orgId]
        );
        if (!$emp || !$emp['face_registered'] || empty($emp['face_descriptor'])) {
            return ['ok' => false, 'similarity' => 0.0, 'error' => 'No face registered for this employee'];
        }

        $stored = json_decode($emp['face_descriptor'], true);
        if (!self::isValidDescriptor($stored)) {
            return ['ok' => false, 'similarity' => 0.0,
                     'error' => 'Stored face descriptor is corrupt — please re-register'];
        }

        $sim = self::similarity(
            array_map('floatval', $clientDescriptor),
            array_map('floatval', $stored)
        );

        return ['ok' => true, 'similarity' => $sim, 'error' => null];
    }

    /**
     * Buddy-punching / duplicate-enrollment guard. Looks for any OTHER active
     * employee in the org whose stored face already matches this descriptor.
     * Intended for use at registration time only (not per-clock-in — O(n) scan).
     */
    public static function findDuplicate(int $orgId, array $descriptor, ?int $excludeEmployeeId = null): ?array {
        $sql    = "SELECT id, first_name, last_name, face_descriptor FROM employees
                    WHERE organization_id = ? AND is_active = 1
                      AND face_registered = 1 AND face_descriptor IS NOT NULL";
        $params = [$orgId];
        if ($excludeEmployeeId !== null) {
            $sql .= ' AND id != ?';
            $params[] = $excludeEmployeeId;
        }

        $rows = Database::fetchAll($sql, $params);
        $clientDesc = array_map('floatval', $descriptor);

        foreach ($rows as $r) {
            $stored = json_decode($r['face_descriptor'], true);
            if (!self::isValidDescriptor($stored)) continue;
            $sim = self::similarity($clientDesc, array_map('floatval', $stored));
            if ($sim >= FACE_CONFIDENCE_THRESHOLD) {
                return [
                    'employee_id' => (int)$r['id'],
                    'name'        => trim($r['first_name'] . ' ' . $r['last_name']),
                    'similarity'  => $sim,
                ];
            }
        }
        return null;
    }
}
