<?php
class BranchController {

    public static function index(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $rows = Database::fetchAll(
            'SELECT b.*, COUNT(e.id) AS employee_count
             FROM branches b
             LEFT JOIN employees e ON e.branch_id = b.id AND e.is_active = 1
             WHERE b.organization_id = ?
             GROUP BY b.id ORDER BY b.name',
            [$orgId]
        );
        Response::success($rows);
    }

    public static function store(): void {
        AuthMiddleware::requireAdmin();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];
        $v = Validator::make($body, ['name' => 'required|max:120']);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        $id = Database::insert('branches', [
            'uuid'            => Database::uuid(),
            'organization_id' => $orgId,
            'name'            => $body['name'],
            'code'            => $body['code']    ?? null,
            'address'         => $body['address']  ?? null,
            'city'            => $body['city']     ?? null,
            'state'           => $body['state']    ?? null,
            'latitude'        => $body['latitude'] ?? null,
            'longitude'       => $body['longitude']?? null,
            'phone'           => $body['phone']    ?? null,
            'email'           => $body['email']    ?? null,
            'is_active'       => 1,
        ]);
        Response::success(['id' => $id], 'Branch created', 201);
    }

    public static function update(int $id): void {
        AuthMiddleware::requireAdmin();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];
        $branch = Database::fetchOne('SELECT id FROM branches WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$branch) Response::notFound('Branch not found');
        Database::update('branches', array_filter([
            'name'      => $body['name']      ?? null,
            'code'      => $body['code']      ?? null,
            'address'   => $body['address']   ?? null,
            'city'      => $body['city']      ?? null,
            'state'     => $body['state']     ?? null,
            'latitude'  => $body['latitude']  ?? null,
            'longitude' => $body['longitude'] ?? null,
            'phone'     => $body['phone']     ?? null,
            'email'     => $body['email']     ?? null,
        ], fn($v) => $v !== null), 'id = ?', [$id]);
        Response::success(null, 'Branch updated');
    }

    public static function destroy(int $id): void {
        AuthMiddleware::requireAdmin();
        $orgId = AuthMiddleware::orgId();
        Database::query('UPDATE branches SET is_active = 0 WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        Response::success(null, 'Branch deactivated');
    }
}
