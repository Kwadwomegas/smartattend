<?php
// ============================================================
// SmartAttend — Webhook Dispatcher
// Signs payloads with HMAC-SHA256 and delivers to all active
// endpoints subscribed to the given event name.
// ============================================================

class WebhookDispatcher {

    /**
     * Fire an event to all active webhooks subscribed to it.
     * Non-blocking: individual delivery failures are logged
     * but do not propagate to the caller.
     */
    public static function fire(int $orgId, string $event, array $data = []): void {
        $hooks = Database::fetchAll(
            "SELECT * FROM webhook_configs
             WHERE organization_id = ? AND is_active = 1
               AND JSON_CONTAINS(events, JSON_QUOTE(?))",
            [$orgId, $event]
        );
        if (empty($hooks)) return;

        $payload = [
            'event'     => $event,
            'timestamp' => date('c'),
            'data'      => $data,
        ];

        foreach ($hooks as $hook) {
            $result = self::sendOne($hook, $payload);
            $now    = date('Y-m-d H:i:s');
            if ($result['ok']) {
                Database::query(
                    'UPDATE webhook_configs SET last_triggered_at=?, last_status=?, failure_count=0 WHERE id=?',
                    [$now, $result['status'], $hook['id']]
                );
            } else {
                Database::query(
                    'UPDATE webhook_configs SET last_triggered_at=?, last_status=?, failure_count=failure_count+1 WHERE id=?',
                    [$now, $result['status'] ?? 0, $hook['id']]
                );
            }
        }
    }

    /**
     * Deliver one payload to one webhook config.
     * Returns ['ok' => bool, 'status' => int|null, 'body' => string].
     */
    public static function sendOne(array $hook, array $payload): array {
        $body      = json_encode($payload);
        $signature = 'sha256=' . hash_hmac('sha256', $body, $hook['secret']);

        $ch = curl_init($hook['url']);
        curl_setopt_array($ch, [
            CURLOPT_POST           => true,
            CURLOPT_POSTFIELDS     => $body,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT        => 10,
            CURLOPT_HTTPHEADER     => [
                'Content-Type: application/json',
                'X-SmartAttend-Signature: ' . $signature,
                'X-SmartAttend-Event: ' . $payload['event'],
                'User-Agent: SmartAttend-Webhooks/1.0',
            ],
        ]);

        $responseBody = curl_exec($ch);
        $httpStatus   = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $curlError    = curl_error($ch);
        curl_close($ch);

        $ok = ($httpStatus >= 200 && $httpStatus < 300);
        return [
            'ok'     => $ok,
            'status' => $httpStatus,
            'body'   => $curlError ?: ($responseBody ?: ''),
        ];
    }
}
