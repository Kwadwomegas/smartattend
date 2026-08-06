<?php
// ============================================================
// SmartAttend — Push Token Controller (Expo push notifications)
// ============================================================

class PushController {

    // POST /api/push/register   { token, platform }
    public static function register(): void {
        AuthMiddleware::requireAny();
        $userId = AuthMiddleware::userId();
        $orgId  = AuthMiddleware::orgId();
        $body   = json_decode(file_get_contents('php://input'), true) ?? [];

        $token = trim($body['token'] ?? '');
        // Expo push tokens look like ExponentPushToken[xxxx] or ExpoPushToken[xxxx]
        if ($token === '' || !preg_match('/^Expo(nent)?PushToken\[[^\]]+\]$/', $token)) {
            Response::error('A valid Expo push token is required', 422);
        }
        $platform = in_array(($body['platform'] ?? ''), ['android', 'ios'], true) ? $body['platform'] : 'android';

        // Upsert: a device token belongs to whoever last registered it.
        Database::query(
            "INSERT INTO push_tokens (user_id, organization_id, token, platform)
             VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE user_id = VALUES(user_id),
                                     organization_id = VALUES(organization_id),
                                     platform = VALUES(platform),
                                     updated_at = CURRENT_TIMESTAMP",
            [$userId, $orgId, $token, $platform]
        );

        Response::success(null, 'Push token registered');
    }

    // POST /api/push/unregister   { token }
    public static function unregister(): void {
        AuthMiddleware::requireAny();
        $userId = AuthMiddleware::userId();
        $body   = json_decode(file_get_contents('php://input'), true) ?? [];
        $token  = trim($body['token'] ?? '');

        if ($token !== '') {
            Database::query('DELETE FROM push_tokens WHERE token = ? AND user_id = ?', [$token, $userId]);
        }
        Response::success(null, 'Push token removed');
    }
}
