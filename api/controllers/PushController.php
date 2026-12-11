<?php
// ============================================================
// SmartAttend — Browser push subscriptions
// ------------------------------------------------------------
// A browser that allows notifications hands us a "subscription"
// (a push-service URL + two keys). We keep one row per browser,
// owned by whoever is signed in on it, and WebPush sends to it.
// ============================================================

class PushController {

    // The server POSTs to whatever endpoint a browser gives us, so only the
    // real browser push services are accepted (anything else would let a
    // user make this server call arbitrary URLs).
    private const ALLOWED_HOSTS = [
        '/^fcm\.googleapis\.com$/',                        // Chrome, Edge (Android), Samsung, Opera
        '/^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/', // Firefox
        '/^([a-z0-9-]+\.)*notify\.windows\.com$/',         // Edge on Windows
        '/^([a-z0-9-]+\.)*push\.apple\.com$/',             // Safari / iPhone home-screen apps
    ];

    // GET /api/push/key — what the browser needs to subscribe.
    public static function key(): void {
        AuthMiddleware::requireAny();
        Response::success([
            'enabled'    => WebPush::enabled(),
            'public_key' => VAPID_PUBLIC_KEY,
        ]);
    }

    // POST /api/push/subscribe  { endpoint, keys: { p256dh, auth } }
    public static function subscribe(): void {
        AuthMiddleware::requireAny();
        if (!WebPush::enabled()) Response::error('Notifications are not set up on this server.', 503);

        $body     = json_decode(file_get_contents('php://input'), true) ?? [];
        $endpoint = trim((string)($body['endpoint'] ?? ''));
        $p256dh   = trim((string)($body['keys']['p256dh'] ?? ''));
        $auth     = trim((string)($body['keys']['auth'] ?? ''));

        if (!self::validEndpoint($endpoint)) Response::error('Unsupported push service.', 422);
        if (strlen(WebPush::b64d($p256dh)) !== 65 || strlen(WebPush::b64d($auth)) !== 16) {
            Response::error('Invalid subscription keys.', 422);
        }

        $userId = AuthMiddleware::userId();
        $orgId  = AuthMiddleware::orgId();
        $hash   = hash('sha256', $endpoint);
        $ua     = substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255);

        // Same browser, new sign-in (shared phone): alerts follow whoever is signed in now.
        $existing = Database::fetchOne('SELECT id FROM push_subscriptions WHERE endpoint_hash = ?', [$hash]);
        if ($existing) {
            Database::update('push_subscriptions', [
                'user_id' => $userId, 'organization_id' => $orgId,
                'p256dh'  => $p256dh, 'auth' => $auth, 'user_agent' => $ua, 'failures' => 0,
            ], 'id = ?', [$existing['id']]);
        } else {
            Database::insert('push_subscriptions', [
                'user_id' => $userId, 'organization_id' => $orgId,
                'endpoint' => $endpoint, 'endpoint_hash' => $hash,
                'p256dh'  => $p256dh, 'auth' => $auth, 'user_agent' => $ua,
            ]);
        }
        Response::success(null, 'Alerts are on for this device.');
    }

    // POST /api/push/unsubscribe  { endpoint }
    public static function unsubscribe(): void {
        AuthMiddleware::requireAny();
        $body     = json_decode(file_get_contents('php://input'), true) ?? [];
        $endpoint = trim((string)($body['endpoint'] ?? ''));
        if ($endpoint !== '') {
            Database::query('DELETE FROM push_subscriptions WHERE endpoint_hash = ? AND user_id = ?',
                [hash('sha256', $endpoint), AuthMiddleware::userId()]);
        }
        Response::success(null, 'Alerts are off for this device.');
    }

    // POST /api/push/test — send yourself a test alert on every device you turned on.
    public static function test(): void {
        AuthMiddleware::requireAny();
        $n = WebPush::toUser(AuthMiddleware::userId(), [
            'title' => 'SmartAttend alerts are working',
            'body'  => 'You will get a notification like this when a presence check is due.',
            'tag'   => 'sa-test',
            'url'   => '/Attendance/',
        ], 300);
        if ($n === 0) Response::error('No device received it. Turn alerts on again on your phone and retry.', 404);
        Response::success(['delivered' => $n], "Test alert sent to $n device" . ($n === 1 ? '' : 's') . '.');
    }

    private static function validEndpoint(string $endpoint): bool {
        if ($endpoint === '' || strlen($endpoint) > 1000) return false;
        $u = parse_url($endpoint);
        if (($u['scheme'] ?? '') !== 'https' || empty($u['host'])) return false;
        if (isset($u['user']) || isset($u['pass'])) return false;
        foreach (self::ALLOWED_HOSTS as $re) {
            if (preg_match($re, strtolower($u['host']))) return true;
        }
        return false;
    }
}
