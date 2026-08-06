<?php
// ============================================================
// SmartAttend — Early Clock-Out Request Controller
// Staff may only clock out after the org min_checkout_time (default 16:00).
// To leave earlier, they submit a request that HR/Admin must approve;
// once approved, the check-out endpoint allows clock-out for that date.
// ============================================================

class EarlyCheckoutController {

    public const DEFAULT_MIN_CHECKOUT = '16:00';

    /** The org's configured minimum clock-out time ("HH:MM"). */
    public static function minCheckoutTime(int $orgId): string {
        $row = Database::fetchOne('SELECT settings FROM organizations WHERE id = ?', [$orgId]);
        $settings = $row ? (json_decode($row['settings'] ?? '{}', true) ?? []) : [];
        $t = $settings['min_checkout_time'] ?? self::DEFAULT_MIN_CHECKOUT;
        return preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', (string)$t) ? $t : self::DEFAULT_MIN_CHECKOUT;
    }

    /** Is there an approved early-checkout request for this employee on $date? */
    public static function hasApproval(int $empId, int $orgId, string $date): bool {
        $row = Database::fetchOne(
            "SELECT id FROM early_checkout_requests
             WHERE employee_id = ? AND organization_id = ? AND request_date = ? AND status = 'approved'
             LIMIT 1",
            [$empId, $orgId, $date]
        );
        return (bool)$row;
    }

    // GET /api/early-checkout
    public static function index(): void {
        AuthMiddleware::requireAny();
        $orgId  = AuthMiddleware::orgId();
        $role   = AuthMiddleware::role();
        $page   = max(1, (int)($_GET['page']  ?? 1));
        $limit  = min((int)($_GET['limit'] ?? DEFAULT_PER_PAGE), MAX_PER_PAGE);
        $offset = ($page - 1) * $limit;
        $status = $_GET['status'] ?? null;

        $where  = ['eco.organization_id = ?'];
        $params = [$orgId];

        if ($role === 'employee') {
            $self = Database::fetchOne(
                'SELECT id FROM employees WHERE user_id = ? AND organization_id = ?',
                [AuthMiddleware::userId(), $orgId]
            );
            if ($self) { $where[] = 'eco.employee_id = ?'; $params[] = $self['id']; }
        }
        if ($status) { $where[] = 'eco.status = ?'; $params[] = $status; }

        $whereSQL = implode(' AND ', $where);
        $total = (int)Database::fetchOne(
            "SELECT COUNT(*) AS cnt FROM early_checkout_requests eco WHERE $whereSQL", $params
        )['cnt'];

        $rows = Database::fetchAll(
            "SELECT eco.*, e.first_name, e.last_name, e.staff_id, e.photo,
                    d.name AS dept_name, ru.email AS reviewed_by_email
             FROM early_checkout_requests eco
             JOIN employees e ON e.id = eco.employee_id
             LEFT JOIN departments d ON d.id = e.department_id
             LEFT JOIN users ru ON ru.id = eco.reviewed_by
             WHERE $whereSQL
             ORDER BY eco.created_at DESC
             LIMIT ? OFFSET ?",
            array_merge($params, [$limit, $offset])
        );

        Response::paginated($rows, $total, $page, $limit);
    }

    // POST /api/early-checkout
    public static function store(): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        if (AuthMiddleware::role() === 'employee') {
            $self = Database::fetchOne(
                'SELECT id FROM employees WHERE user_id = ? AND organization_id = ? AND is_active = 1',
                [AuthMiddleware::userId(), $orgId]
            );
            if (!$self) Response::notFound('Employee profile not found. Contact HR.');
            $body['employee_id'] = $self['id'];
        }

        $v = Validator::make($body, [
            'employee_id' => 'required|numeric',
            'reason'      => 'required|min:5',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        $empId = (int)$body['employee_id'];
        $emp = Database::fetchOne(
            'SELECT id FROM employees WHERE id = ? AND organization_id = ? AND is_active = 1',
            [$empId, $orgId]
        );
        if (!$emp) Response::notFound('Employee not found');

        // Default to today; allow an explicit date (today or future only).
        $date  = preg_match('/^\d{4}-\d{2}-\d{2}$/', $body['request_date'] ?? '')
            ? $body['request_date'] : date('Y-m-d');
        if ($date < date('Y-m-d')) Response::error('Date cannot be in the past', 400);

        // One active request per employee per date.
        $dup = Database::fetchOne(
            "SELECT id, status FROM early_checkout_requests
             WHERE employee_id = ? AND request_date = ? AND status IN ('pending','approved')",
            [$empId, $date]
        );
        if ($dup) {
            $msg = $dup['status'] === 'approved'
                ? 'You already have an approved early clock-out for this date.'
                : 'You already have a pending early clock-out request for this date.';
            Response::error($msg, 409);
        }

        $desiredTime = null;
        if (!empty($body['desired_time']) && preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $body['desired_time'])) {
            $desiredTime = $body['desired_time'] . ':00';
        }

        $id = Database::insert('early_checkout_requests', [
            'uuid'            => Database::uuid(),
            'organization_id' => $orgId,
            'employee_id'     => $empId,
            'request_date'    => $date,
            'desired_time'    => $desiredTime,
            'reason'          => substr(trim($body['reason']), 0, 1000),
            'status'          => 'pending',
        ]);

        // Notify HR + Admins
        $reviewers = Database::fetchAll(
            "SELECT id FROM users WHERE organization_id = ? AND role IN ('hr_manager','org_admin') AND is_active = 1",
            [$orgId]
        );
        foreach ($reviewers as $r) {
            Database::insert('notifications', [
                'uuid'            => Database::uuid(),
                'organization_id' => $orgId,
                'user_id'         => (int)$r['id'],
                'type'            => 'early_checkout_request',
                'title'           => 'Early Clock-Out Request',
                'message'         => "An employee requested to clock out early on {$date}",
                'data'            => json_encode(['early_checkout_id' => $id]),
            ]);
        }

        self::audit($orgId, 'early_checkout.submit', $id, ['date' => $date]);
        Response::success(['early_checkout_id' => $id], 'Early clock-out request submitted', 201);
    }

    // PATCH /api/early-checkout/{id}/review
    public static function review(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $v = Validator::make($body, ['status' => 'required|in:approved,rejected']);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        $req = Database::fetchOne(
            'SELECT * FROM early_checkout_requests WHERE id = ? AND organization_id = ?',
            [$id, $orgId]
        );
        if (!$req) Response::notFound('Request not found');
        if ($req['status'] !== 'pending') Response::error('This request has already been reviewed', 400);

        // Atomic claim: only review if still pending (blocks concurrent reviewers).
        $claimed = Database::update('early_checkout_requests', [
            'status'      => $body['status'],
            'reviewed_by' => AuthMiddleware::userId(),
            'reviewed_at' => date('Y-m-d H:i:s'),
            'review_note' => $body['note'] ?? null,
        ], "id = ? AND organization_id = ? AND status = 'pending'", [$id, $orgId]);

        if ($claimed === 0) {
            Response::error('This request has already been reviewed', 409);
        }

        // Notify the employee
        $empUser = Database::fetchOne(
            'SELECT u.id FROM users u JOIN employees e ON e.user_id = u.id WHERE e.id = ?',
            [$req['employee_id']]
        );
        if ($empUser) {
            $verb = $body['status'] === 'approved'
                ? 'approved — you may now clock out early on ' . $req['request_date']
                : 'rejected';
            Database::insert('notifications', [
                'uuid'            => Database::uuid(),
                'organization_id' => $orgId,
                'user_id'         => (int)$empUser['id'],
                'type'            => 'early_checkout_update',
                'title'           => 'Early Clock-Out Request ' . ucfirst($body['status']),
                'message'         => "Your early clock-out request for {$req['request_date']} was {$verb}.",
                'data'            => json_encode(['early_checkout_id' => $id]),
            ]);
        }

        self::audit($orgId, 'early_checkout.review', $id, ['status' => $body['status'], 'note' => $body['note'] ?? null]);
        Response::success(null, 'Early clock-out request ' . $body['status']);
    }

    // PATCH /api/early-checkout/{id}/cancel
    public static function cancel(int $id): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();
        $role  = AuthMiddleware::role();

        $req = Database::fetchOne(
            'SELECT eco.*, e.user_id FROM early_checkout_requests eco
             JOIN employees e ON e.id = eco.employee_id
             WHERE eco.id = ? AND eco.organization_id = ?',
            [$id, $orgId]
        );
        if (!$req) Response::notFound('Request not found');
        if ($role === 'employee' && (int)$req['user_id'] !== AuthMiddleware::userId()) {
            Response::forbidden('You can only cancel your own requests');
        }
        // Once approved (or rejected) the request is final and cannot be cancelled.
        if ($req['status'] !== 'pending') {
            Response::error('This request has already been ' . $req['status'] . ' and can no longer be cancelled.', 400);
        }

        // Atomic claim: only cancel if still pending.
        $claimed = Database::update('early_checkout_requests', [
            'status'      => 'cancelled',
            'reviewed_by' => AuthMiddleware::userId(),
            'reviewed_at' => date('Y-m-d H:i:s'),
            'review_note' => 'Cancelled by ' . $role,
        ], "id = ? AND organization_id = ? AND status = 'pending'", [$id, $orgId]);

        if ($claimed === 0) {
            Response::error('This request can no longer be cancelled — it was just actioned.', 409);
        }

        self::audit($orgId, 'early_checkout.cancel', $id, []);
        Response::success(null, 'Early clock-out request cancelled');
    }

    private static function audit(int $orgId, string $action, int $modelId, array $values): void {
        Database::insert('audit_logs', [
            'organization_id' => $orgId,
            'user_id'         => AuthMiddleware::userId(),
            'action'          => $action,
            'model'           => 'early_checkout_requests',
            'model_id'        => $modelId,
            'new_values'      => json_encode($values),
            'ip_address'      => $_SERVER['REMOTE_ADDR'] ?? null,
            'user_agent'      => substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 255),
        ]);
    }
}
