<?php
// ============================================================
// SmartAttend — JSON Response Helper
// ============================================================

class Response {

    public static function json($data, int $status = 200): void {
        // Discard any stray output (PHP notices, warnings, BOM bytes) so the
        // response body is guaranteed to be pure JSON.
        if (ob_get_level() > 0) {
            $stray = ob_get_clean();
            if ($stray !== '' && $stray !== false && APP_DEBUG) {
                // In debug mode, surface the stray output inside the response so
                // developers can see what was leaking.
                if (is_array($data)) {
                    $data['_php_output'] = $stray;
                }
            }
        }

        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }

    public static function success($data = null, string $message = 'Success', int $status = 200): void {
        self::json([
            'success' => true,
            'message' => $message,
            'data'    => $data,
        ], $status);
    }

    public static function paginated(array $items, int $total, int $page, int $perPage, $extra = null): void {
        $body = [
            'success'    => true,
            'message'    => 'Success',
            'data'       => $items,
            'pagination' => [
                'total'        => $total,
                'per_page'     => $perPage,
                'current_page' => $page,
                'last_page'    => (int) ceil($total / $perPage),
            ],
        ];
        // Accept either a string message or an array of extra top-level fields
        if (is_string($extra)) {
            $body['message'] = $extra;
        } elseif (is_array($extra)) {
            $body = array_merge($body, $extra);
        }
        self::json($body);
    }

    public static function error(string $message, int $status = 400, $errors = null): void {
        $body = ['success' => false, 'message' => $message];
        if ($errors !== null) $body['errors'] = $errors;
        self::json($body, $status);
    }

    public static function unauthorized(string $message = 'Unauthorized'): void {
        self::error($message, 401);
    }

    public static function forbidden(string $message = 'Forbidden'): void {
        self::error($message, 403);
    }

    public static function notFound(string $message = 'Resource not found'): void {
        self::error($message, 404);
    }

    public static function serverError(string $message = 'Internal server error'): void {
        self::error($message, 500);
    }

    /**
     * Emit a Cache-Control header so browsers (and the JS in-memory cache) can
     * reuse stable GET responses without hitting the server again.
     *
     * Call this BEFORE Response::success() on read-only list endpoints whose
     * data changes infrequently (departments, branches, shifts, holidays, etc.).
     *
     * @param int $maxAge  Seconds the response may be reused (default 5 minutes)
     */
    public static function withCache(int $maxAge = 300): void {
        header("Cache-Control: private, max-age={$maxAge}");
    }
}
