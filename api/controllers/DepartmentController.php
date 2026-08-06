<?php
class DepartmentController {

    public static function index(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $rows = Database::fetchAll(
            'SELECT d.*, b.name AS branch_name, COUNT(e.id) AS employee_count
             FROM departments d
             LEFT JOIN branches b ON b.id = d.branch_id
             LEFT JOIN employees e ON e.department_id = d.id AND e.is_active = 1
             WHERE d.organization_id = ? AND d.is_active = 1
             GROUP BY d.id ORDER BY d.name',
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

        $id = Database::insert('departments', [
            'uuid'            => Database::uuid(),
            'organization_id' => $orgId,
            'branch_id'       => $body['branch_id']   ?? null,
            'name'            => $body['name'],
            'code'            => $body['code']         ?? null,
            'description'     => $body['description']  ?? null,
            'is_active'       => 1,
        ]);
        Response::success(['id' => $id], 'Department created', 201);
    }

    public static function update(int $id): void {
        AuthMiddleware::requireAdmin();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];
        $dept  = Database::fetchOne('SELECT id FROM departments WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$dept) Response::notFound('Department not found');
        Database::update('departments', array_filter([
            'name'        => $body['name']        ?? null,
            'code'        => $body['code']         ?? null,
            'description' => $body['description']  ?? null,
            'branch_id'   => $body['branch_id']    ?? null,
        ], fn($v) => $v !== null), 'id = ?', [$id]);
        Response::success(null, 'Department updated');
    }

    public static function destroy(int $id): void {
        AuthMiddleware::requireAdmin();
        $orgId = AuthMiddleware::orgId();
        Database::query('UPDATE departments SET is_active = 0 WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        Response::success(null, 'Department deactivated');
    }
}
