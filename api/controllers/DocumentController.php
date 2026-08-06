<?php
// ============================================================
// SmartAttend — Employee Document Management Controller
// ============================================================

class DocumentController {

    private static string $uploadDir = __DIR__ . '/../../uploads/documents/';
    private static array  $allowed   = [
        'application/pdf'                                                          => 'pdf',
        'image/jpeg'                                                               => 'jpg',
        'image/png'                                                                => 'png',
        'application/msword'                                                       => 'doc',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document' => 'docx',
    ];

    // GET /api/employees/{id}/documents
    public static function index(int $empId): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();

        $emp = Database::fetchOne(
            'SELECT id FROM employees WHERE id = ? AND organization_id = ?', [$empId, $orgId]);
        if (!$emp) Response::notFound('Employee not found');

        $docs = Database::fetchAll(
            "SELECT d.*, u.email AS uploaded_by_email
             FROM employee_documents d
             JOIN users u ON u.id = d.uploaded_by
             WHERE d.employee_id = ? AND d.organization_id = ?
             ORDER BY d.created_at DESC",
            [$empId, $orgId]
        );

        // Add expiry status flag
        $today = date('Y-m-d');
        foreach ($docs as &$doc) {
            if ($doc['expires_at']) {
                $daysLeft = (int)floor((strtotime($doc['expires_at']) - strtotime($today)) / 86400);
                $doc['days_until_expiry'] = $daysLeft;
                $doc['expiry_status'] = $daysLeft < 0 ? 'expired'
                    : ($daysLeft <= 30 ? 'expiring_soon' : 'valid');
            } else {
                $doc['days_until_expiry'] = null;
                $doc['expiry_status']     = 'no_expiry';
            }
        }
        unset($doc);

        Response::success($docs);
    }

    // POST /api/employees/{id}/documents
    public static function store(int $empId): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();

        $emp = Database::fetchOne(
            'SELECT id FROM employees WHERE id = ? AND organization_id = ?', [$empId, $orgId]);
        if (!$emp) Response::notFound('Employee not found');

        // Validate form fields (multipart)
        $title  = trim($_POST['title']  ?? '');
        $type   = trim($_POST['document_type'] ?? 'other');
        $notes  = trim($_POST['notes']  ?? '');
        $expiry = trim($_POST['expires_at'] ?? '');

        if (empty($title)) Response::error('Document title is required', 422);

        $validTypes = ['contract','national_id','passport','certificate','performance_review','medical','other'];
        if (!in_array($type, $validTypes, true)) $type = 'other';

        // Expiry is optional. If provided it must be a valid date and in the future —
        // a document can never be uploaded already "expired".
        if ($expiry !== '') {
            if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $expiry) || strtotime($expiry) === false) {
                Response::error('Invalid expiry date', 422);
            }
            if ($expiry < date('Y-m-d')) {
                Response::error('Expiry date cannot be in the past. Leave it blank if the document does not expire.', 422);
            }
        }

        if (!isset($_FILES['file']) || $_FILES['file']['error'] !== UPLOAD_ERR_OK) {
            Response::error('File upload failed or no file provided', 422);
        }

        $file     = $_FILES['file'];
        $mimeType = mime_content_type($file['tmp_name']);

        if (!array_key_exists($mimeType, self::$allowed)) {
            Response::error('Unsupported file type. Allowed: PDF, JPG, PNG, DOC, DOCX', 422);
        }

        // 10 MB max
        if ($file['size'] > 10 * 1024 * 1024) {
            Response::error('File too large. Maximum size is 10 MB', 422);
        }

        // Build safe filename: emp_{id}_{uuid}.ext
        $ext      = self::$allowed[$mimeType];
        $uuid     = Database::uuid();
        $safeName = "emp_{$empId}_{$uuid}.{$ext}";
        $destPath = self::$uploadDir . $safeName;

        if (!is_dir(self::$uploadDir)) {
            mkdir(self::$uploadDir, 0755, true);
        }

        if (!move_uploaded_file($file['tmp_name'], $destPath)) {
            Response::serverError('Failed to save file');
        }

        $id = Database::insert('employee_documents', [
            'uuid'            => $uuid,
            'organization_id' => $orgId,
            'employee_id'     => $empId,
            'document_type'   => $type,
            'title'           => $title,
            'file_path'       => 'uploads/documents/' . $safeName,
            'file_name'       => $file['name'],
            'file_size'       => $file['size'],
            'mime_type'       => $mimeType,
            'expires_at'      => $expiry ?: null,
            'notes'           => $notes ?: null,
            'uploaded_by'     => AuthMiddleware::userId(),
        ]);

        Response::success(['document_id' => $id], 'Document uploaded successfully', 201);
    }

    // DELETE /api/documents/{id}
    public static function destroy(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();

        $doc = Database::fetchOne(
            'SELECT * FROM employee_documents WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$doc) Response::notFound('Document not found');

        // FIX #5: reconstruct the full path from a trusted base directory + the
        // stored filename only (never trust the full stored path directly).
        // basename() strips any directory traversal sequences.
        $fullPath = rtrim(UPLOAD_PATH, '/') . '/documents/' . basename($doc['file_path']);
        if (file_exists($fullPath)) {
            @unlink($fullPath);
        }

        Database::query('DELETE FROM employee_documents WHERE id = ?', [$id]);
        Response::success(null, 'Document deleted');
    }

    // GET /api/documents/{id}/download
    public static function download(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();

        $doc = Database::fetchOne(
            'SELECT * FROM employee_documents WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$doc) Response::notFound('Document not found');

        // FIX #5: reconstruct from base directory + filename only (no path traversal).
        $fullPath = rtrim(UPLOAD_PATH, '/') . '/documents/' . basename($doc['file_path']);
        if (!file_exists($fullPath)) Response::notFound('File not found on server');

        // FIX #4: use RFC 5987 encoding for Content-Disposition to prevent
        // header injection via newlines or non-ASCII characters in filenames.
        $safeName = rawurlencode(preg_replace('/[\r\n\x00-\x1f\x7f]/', '', basename($doc['file_name'])));

        // Validate MIME type is one we served (defence-in-depth)
        $allowed = ['application/pdf', 'image/jpeg', 'image/png',
                    'application/msword',
                    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
        $mimeType = in_array($doc['mime_type'], $allowed, true) ? $doc['mime_type'] : 'application/octet-stream';

        // Stream the file
        while (ob_get_level() > 0) ob_end_clean();
        header('Content-Type: ' . $mimeType);
        header("Content-Disposition: attachment; filename*=UTF-8''{$safeName}");
        header('Content-Length: ' . filesize($fullPath));
        header('Cache-Control: no-store, no-cache');
        header('X-Content-Type-Options: nosniff');
        readfile($fullPath);
        exit;
    }

    // GET /api/documents/expiring  — docs expiring within N days
    public static function expiring(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $days  = max(1, min((int)($_GET['days'] ?? 30), 365));

        $rows = Database::fetchAll(
            "SELECT d.*, e.first_name, e.last_name, e.staff_id
             FROM employee_documents d
             JOIN employees e ON e.id = d.employee_id
             WHERE d.organization_id = ?
               AND d.expires_at IS NOT NULL
               AND d.expires_at BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL ? DAY)
             ORDER BY d.expires_at ASC",
            [$orgId, $days]
        );

        Response::success($rows);
    }
}
