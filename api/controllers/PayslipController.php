<?php
// ============================================================
// SmartAttend — Payslip Controller
// ============================================================

class PayslipController {

    private const UPLOAD_DIR  = __DIR__ . '/../../public/uploads/payslips/';
    private const MAX_SIZE    = 10 * 1024 * 1024; // 10 MB

    // GET /api/payslips  (HR: all; employee: own)
    public static function index(): void {
        AuthMiddleware::requireAny();
        $orgId  = AuthMiddleware::orgId();
        $userId = AuthMiddleware::userId();
        $role   = AuthMiddleware::role();

        $page   = max(1, (int)($_GET['page'] ?? 1));
        $limit  = min((int)($_GET['limit'] ?? 20), 100);
        $offset = ($page - 1) * $limit;

        if (in_array($role, ['super_admin','org_admin','hr_manager'], true)) {
            // HR view — filter by employee if provided
            $empId = !empty($_GET['employee_id']) ? (int)$_GET['employee_id'] : null;
            $where  = ['p.organization_id = ?'];
            $params = [$orgId];
            if ($empId) { $where[] = 'p.employee_id = ?'; $params[] = $empId; }
            $whereSQL = implode(' AND ', $where);
            $total = (int)Database::fetchOne(
                "SELECT COUNT(*) AS cnt FROM payslips p WHERE $whereSQL", $params
            )['cnt'];
            $rows = Database::fetchAll(
                "SELECT p.*, CONCAT(e.first_name,' ',e.last_name) AS employee_name,
                        e.staff_id,
                        CONCAT(u.email) AS uploader_email
                 FROM payslips p
                 JOIN employees e ON e.id = p.employee_id
                 JOIN users u ON u.id = p.uploaded_by
                 WHERE $whereSQL
                 ORDER BY p.period_start DESC
                 LIMIT ? OFFSET ?",
                array_merge($params, [$limit, $offset])
            );
        } else {
            // Employee — own payslips only
            $emp = Database::fetchOne(
                'SELECT id FROM employees WHERE user_id = ? AND organization_id = ?',
                [$userId, $orgId]
            );
            if (!$emp) Response::success(['payslips' => [], 'total' => 0]);
            $total = (int)Database::fetchOne(
                'SELECT COUNT(*) AS cnt FROM payslips WHERE employee_id = ? AND organization_id = ?',
                [$emp['id'], $orgId]
            )['cnt'];
            $rows = Database::fetchAll(
                'SELECT * FROM payslips WHERE employee_id = ? AND organization_id = ?
                 ORDER BY period_start DESC LIMIT ? OFFSET ?',
                [$emp['id'], $orgId, $limit, $offset]
            );
        }

        Response::success(['payslips' => $rows, 'total' => $total, 'page' => $page, 'limit' => $limit]);
    }

    // POST /api/payslips  (HR upload — multipart form)
    public static function store(): void {
        AuthMiddleware::requireHR();
        $orgId  = AuthMiddleware::orgId();
        $userId = AuthMiddleware::userId();

        $empId       = (int)($_POST['employee_id'] ?? 0);
        $periodLabel = trim($_POST['period_label'] ?? '');
        $periodStart = $_POST['period_start'] ?? '';
        $periodEnd   = $_POST['period_end']   ?? '';

        if (!$empId || !$periodLabel || !$periodStart || !$periodEnd) {
            Response::error('employee_id, period_label, period_start and period_end are required', 422);
        }

        // Verify employee belongs to org
        $emp = Database::fetchOne(
            'SELECT id FROM employees WHERE id = ? AND organization_id = ? AND is_active = 1',
            [$empId, $orgId]
        );
        if (!$emp) Response::notFound('Employee not found');

        if (empty($_FILES['file']) || $_FILES['file']['error'] !== UPLOAD_ERR_OK) {
            Response::error('No file uploaded or upload error', 422);
        }

        $file = $_FILES['file'];
        if ($file['size'] > self::MAX_SIZE) Response::error('File must be under 10 MB', 422);

        $ext = strtolower(pathinfo($file['name'], PATHINFO_EXTENSION));
        if (!in_array($ext, ['pdf'], true)) Response::error('Only PDF files are accepted', 422);

        if (!is_dir(self::UPLOAD_DIR)) mkdir(self::UPLOAD_DIR, 0755, true);

        $safeName = 'payslip_' . $orgId . '_' . $empId . '_' . date('Ym') . '_' . bin2hex(random_bytes(4)) . '.pdf';
        $dest     = self::UPLOAD_DIR . $safeName;
        if (!move_uploaded_file($file['tmp_name'], $dest)) {
            Response::error('Failed to save file', 500);
        }

        $id = Database::insert('payslips', [
            'organization_id' => $orgId,
            'employee_id'     => $empId,
            'period_label'    => $periodLabel,
            'period_start'    => $periodStart,
            'period_end'      => $periodEnd,
            'file_path'       => 'public/uploads/payslips/' . $safeName,
            'file_name'       => $file['name'],
            'file_size'       => $file['size'],
            'uploaded_by'     => $userId,
        ]);

        // Notify employee
        $empUser = Database::fetchOne(
            'SELECT u.id FROM employees e JOIN users u ON u.id = e.user_id WHERE e.id = ?',
            [$empId]
        );
        if ($empUser) {
            Database::insert('notifications', [
                'uuid'            => Database::uuid(),
                'organization_id' => $orgId,
                'user_id'         => $empUser['id'],
                'type'            => 'payslip_uploaded',
                'title'           => 'Payslip Available',
                'message'         => "Your payslip for {$periodLabel} is now available.",
                'data'            => json_encode(['payslip_id' => $id]),
            ]);
        }

        Response::success(['id' => $id], 'Payslip uploaded', 201);
    }

    // GET /api/payslips/{id}/download
    public static function download(int $id): void {
        AuthMiddleware::requireAny();
        $orgId  = AuthMiddleware::orgId();
        $userId = AuthMiddleware::userId();
        $role   = AuthMiddleware::role();

        $ps = Database::fetchOne(
            'SELECT p.*, e.user_id AS emp_user_id FROM payslips p
             JOIN employees e ON e.id = p.employee_id
             WHERE p.id = ? AND p.organization_id = ?',
            [$id, $orgId]
        );
        if (!$ps) Response::notFound('Payslip not found');

        // Employees can only download their own
        if (!in_array($role, ['super_admin','org_admin','hr_manager'], true)) {
            if ((int)$ps['emp_user_id'] !== $userId) {
                Response::error('Access denied', 403);
            }
        }

        $path = __DIR__ . '/../../' . $ps['file_path'];
        if (!file_exists($path)) Response::error('File not found on disk', 404);

        header('Content-Type: application/pdf');
        header('Content-Disposition: attachment; filename="' . addslashes($ps['file_name']) . '"');
        header('Content-Length: ' . filesize($path));
        ob_end_clean();
        readfile($path);
        exit;
    }

    // DELETE /api/payslips/{id}
    public static function destroy(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();

        $ps = Database::fetchOne(
            'SELECT id, file_path FROM payslips WHERE id = ? AND organization_id = ?',
            [$id, $orgId]
        );
        if (!$ps) Response::notFound('Payslip not found');

        $path = __DIR__ . '/../../' . $ps['file_path'];
        if (file_exists($path)) @unlink($path);

        Database::query('DELETE FROM payslips WHERE id = ?', [$id]);
        Response::success(null, 'Payslip deleted');
    }
}
