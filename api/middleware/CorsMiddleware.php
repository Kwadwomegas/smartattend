<?php
// ============================================================
// SmartAttend — CORS Middleware
// ============================================================

class CorsMiddleware {

    // FIX #9: always use an explicit allowlist — never bypass in development mode.
    // Add extra origins via the APP_ALLOWED_ORIGINS env var (comma-separated).
    // Example (httpd.conf):  SetEnv APP_ALLOWED_ORIGINS http://localhost:3000,http://localhost:8080
    private static array $defaultOrigins = [
        'http://localhost',
        'http://localhost:3000',
        'http://localhost:8080',
        'http://127.0.0.1',
        'http://127.0.0.1:3000',
        'https://smarterattend.com',
        'https://www.smarterattend.com',
    ];

    /** Derive a bare origin (scheme://host[:port]) from a URL that may include a path. */
    private static function originOf(string $url): string {
        $p = parse_url($url);
        if (empty($p['scheme']) || empty($p['host'])) return '';
        return $p['scheme'] . '://' . $p['host'] . (isset($p['port']) ? ':' . $p['port'] : '');
    }

    public static function handle(): void {
        $origin = $_SERVER['HTTP_ORIGIN'] ?? '';

        // Build the full allowed-origins set (hardcoded defaults + APP_URL origin + env overrides)
        $extraRaw = getenv('APP_ALLOWED_ORIGINS') ?: '';
        $extra     = $extraRaw ? array_map('trim', explode(',', $extraRaw)) : [];
        $appOrigin = self::originOf(APP_URL);
        $allowed   = array_values(array_filter(array_unique(
            array_merge(self::$defaultOrigins, $appOrigin ? [$appOrigin] : [], $extra)
        )));

        if ($origin && in_array($origin, $allowed, true)) {
            header("Access-Control-Allow-Origin: $origin");
        } else {
            // Fall back to the app's own origin (NEVER a value containing a path).
            header('Access-Control-Allow-Origin: ' . ($appOrigin ?: 'https://smarterattend.com'));
        }
        header('Vary: Origin');

        header('Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS');
        header('Access-Control-Allow-Headers: Authorization, X-Authorization, Content-Type, X-Requested-With, X-Organization-ID, X-Client-Id');
        header('Access-Control-Allow-Credentials: true');
        header('Access-Control-Max-Age: 86400');

        if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
            http_response_code(204);
            exit;
        }
    }
}
