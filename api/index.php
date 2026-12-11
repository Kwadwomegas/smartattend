<?php
// declare(strict_types) MUST be the very first statement — nothing before it.
declare(strict_types=1);

// ============================================================
// SmartAttend — API Router (Front Controller)
// ============================================================

// Output buffering: prevents any stray PHP notice/warning from appearing
// before the JSON body and breaking json_decode on the client.
ob_start();

// Never show PHP errors in the HTTP response — they corrupt the JSON body.
// All errors are written to the PHP error log instead.
ini_set('display_errors', '0');
ini_set('log_errors', '1');

// Bootstrap
require_once __DIR__ . '/../config/app.php';
require_once __DIR__ . '/../config/database.php';

// Helpers
require_once __DIR__ . '/helpers/JWT.php';
require_once __DIR__ . '/helpers/Response.php';
require_once __DIR__ . '/helpers/Validator.php';
require_once __DIR__ . '/helpers/Mailer.php';
require_once __DIR__ . '/helpers/Password.php';
require_once __DIR__ . '/helpers/Upload.php';
require_once __DIR__ . '/helpers/StatsService.php';
require_once __DIR__ . '/helpers/WebhookDispatcher.php';
require_once __DIR__ . '/helpers/BreakService.php';
require_once __DIR__ . '/helpers/DeviceEventService.php';
require_once __DIR__ . '/helpers/XLSXWriter.php';
require_once __DIR__ . '/helpers/FaceMatcher.php';
require_once __DIR__ . '/helpers/WebPush.php';

// Models
require_once __DIR__ . '/models/Database.php';

// Middleware
require_once __DIR__ . '/middleware/CorsMiddleware.php';
require_once __DIR__ . '/middleware/AuthMiddleware.php';

// Controllers
require_once __DIR__ . '/controllers/AuthController.php';
require_once __DIR__ . '/controllers/AttendanceController.php';
require_once __DIR__ . '/controllers/EmployeeController.php';
require_once __DIR__ . '/controllers/DashboardController.php';
require_once __DIR__ . '/controllers/LeaveController.php';
require_once __DIR__ . '/controllers/ReportController.php';
require_once __DIR__ . '/controllers/BranchController.php';
require_once __DIR__ . '/controllers/DepartmentController.php';
require_once __DIR__ . '/controllers/ShiftController.php';
require_once __DIR__ . '/controllers/GeofenceController.php';
require_once __DIR__ . '/controllers/NotificationController.php';
require_once __DIR__ . '/controllers/HolidayController.php';
require_once __DIR__ . '/controllers/SettingsController.php';
require_once __DIR__ . '/controllers/CorrectionController.php';
require_once __DIR__ . '/controllers/FieldAttendanceController.php';
require_once __DIR__ . '/controllers/EarlyCheckoutController.php';
require_once __DIR__ . '/controllers/PresenceController.php';
require_once __DIR__ . '/controllers/PushController.php';
require_once __DIR__ . '/controllers/RewardsController.php';
require_once __DIR__ . '/controllers/DocumentController.php';
require_once __DIR__ . '/controllers/AnalyticsController.php';
require_once __DIR__ . '/controllers/SuperAdminController.php';
require_once __DIR__ . '/controllers/AnnouncementController.php';
require_once __DIR__ . '/controllers/PayslipController.php';
require_once __DIR__ . '/controllers/WebhookController.php';
require_once __DIR__ . '/controllers/ScheduledReportController.php';
require_once __DIR__ . '/controllers/DeviceController.php';

// PHP version guard
if (PHP_MAJOR_VERSION < 7 || (PHP_MAJOR_VERSION === 7 && PHP_MINOR_VERSION < 4)) {
    http_response_code(500);
    header('Content-Type: application/json');
    echo json_encode(['success' => false, 'message' => 'PHP 7.4+ required. Current: ' . PHP_VERSION]);
    exit;
}

// ---- CORS first ----
CorsMiddleware::handle();

// ---- Parse request ----
$method = $_SERVER['REQUEST_METHOD'];

// Route is passed as ?_path=/auth/login — this bypasses mod_rewrite entirely.
// The JS client always calls /Attendance/api/index.php?_path=<route>.
// Fallback: also support the old REQUEST_URI style for backward compatibility.
if (isset($_GET['_path']) && $_GET['_path'] !== '') {
    $uri = '/' . ltrim($_GET['_path'], '/');
} else {
    $uri = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
    $base = '/Attendance/api';
    if (strpos($uri, $base) === 0) {
        $uri = substr($uri, strlen($base));
    }
    $uri = '/' . ltrim($uri, '/');
}

// ---- Router ----
$routes = [
    // Auth
    'POST /auth/login'           => [AuthController::class, 'login'],
    'POST /auth/refresh'         => [AuthController::class, 'refresh'],
    'POST /auth/logout'          => [AuthController::class, 'logout'],
    'POST /auth/heartbeat'       => [AuthController::class, 'heartbeat'],
    'GET  /auth/me'              => [AuthController::class, 'me'],
    'POST /auth/change-password' => [AuthController::class, 'changePassword'],
    'POST /auth/forgot-password' => [AuthController::class, 'forgotPassword'],
    'POST /auth/reset-password'  => [AuthController::class, 'resetPassword'],

    // Dashboard
    'GET  /dashboard/stats'      => [DashboardController::class, 'stats'],

    // Attendance
    'POST /attendance/check-in'   => [AttendanceController::class, 'checkIn'],
    'POST /attendance/check-out'  => [AttendanceController::class, 'checkOut'],
    'POST /attendance/break/start' => [AttendanceController::class, 'breakStart'],
    'POST /attendance/break/end'   => [AttendanceController::class, 'breakEnd'],
    'GET /attendance/break/window' => [AttendanceController::class, 'breakWindow'],
    'POST /attendance/face-fail'  => [AttendanceController::class, 'logFaceFail'],
    'GET  /attendance'            => [AttendanceController::class, 'index'],
    'GET  /attendance/today'      => [AttendanceController::class, 'todaySummary'],

    // Employees
    'GET    /employees'             => [EmployeeController::class, 'index'],
    'POST   /employees'             => [EmployeeController::class, 'store'],
    'POST   /employees/bulk'        => [EmployeeController::class, 'bulkImport'],
    'GET    /employees/supervisors' => [EmployeeController::class, 'supervisors'],

    // Leaves
    'GET    /leaves'              => [LeaveController::class, 'index'],
    'POST   /leaves'              => [LeaveController::class, 'store'],

    // Branches
    'GET    /branches'            => [BranchController::class, 'index'],
    'POST   /branches'            => [BranchController::class, 'store'],

    // Departments
    'GET    /departments'         => [DepartmentController::class, 'index'],
    'POST   /departments'         => [DepartmentController::class, 'store'],

    // Shifts
    'GET    /shifts'              => [ShiftController::class, 'index'],
    'POST   /shifts'              => [ShiftController::class, 'store'],

    // Reports
    'GET    /reports/daily'       => [ReportController::class, 'daily'],
    'GET    /reports/monthly'     => [ReportController::class, 'monthly'],
    'GET    /reports/employee'    => [ReportController::class, 'employee'],
    'GET    /reports/late'        => [ReportController::class, 'lateReport'],
    'GET    /reports/absentee'    => [ReportController::class, 'absenteeReport'],
    'GET    /reports/overtime'    => [ReportController::class, 'overtimeReport'],
    'GET    /reports/exceptions'  => [ReportController::class, 'exceptions'],
    'GET    /reports/leave'       => [ReportController::class, 'leave'],

    // Geofences
    'GET    /geofences'           => [GeofenceController::class, 'index'],
    'POST   /geofences'           => [GeofenceController::class, 'store'],

    // Notifications
    'GET    /notifications'       => [NotificationController::class, 'index'],
    'POST   /notifications/read-all' => [NotificationController::class, 'markAllRead'],

    // Holidays
    'GET    /holidays'            => [HolidayController::class, 'index'],
    'POST   /holidays'            => [HolidayController::class, 'store'],

    // Settings & Audit
    'GET    /settings'            => [SettingsController::class, 'get'],
    'PUT    /settings'            => [SettingsController::class, 'update'],
    'GET    /audit-logs'          => [SettingsController::class, 'auditLogs'],

    // Attendance Corrections
    'GET    /corrections'         => [CorrectionController::class, 'index'],
    'POST   /corrections'         => [CorrectionController::class, 'store'],

    // Field Attendance Requests (temporary remote-work permission)
    'GET    /field-attendance'       => [FieldAttendanceController::class, 'index'],
    'POST   /field-attendance'       => [FieldAttendanceController::class, 'store'],
    'GET    /field-attendance/stats' => [FieldAttendanceController::class, 'stats'],

    // Early Clock-Out Requests
    'GET    /early-checkout'         => [EarlyCheckoutController::class, 'index'],
    'POST   /early-checkout'         => [EarlyCheckoutController::class, 'store'],


    // Presence Integrity (mid-shift verification & monitoring)
    'GET    /presence'               => [PresenceController::class, 'index'],
    'GET    /presence/stats'         => [PresenceController::class, 'stats'],
    'GET    /presence/pending'       => [PresenceController::class, 'pending'],
    'POST   /presence/ping'          => [PresenceController::class, 'ping'],
    'POST   /presence/spot-check'    => [PresenceController::class, 'spotCheck'],
    'POST   /presence/run-due'       => [PresenceController::class, 'runDue'],
    'POST   /presence/{id}/respond'  => [PresenceController::class, 'respond'],
    'POST   /presence/{id}/defer'    => [PresenceController::class, 'defer'],
    'GET    /presence/policy'        => [PresenceController::class, 'policy'],
    'PUT    /presence/policy'        => [PresenceController::class, 'updatePolicy'],

    // Browser push notifications (presence alerts)
    'GET    /push/key'               => [PushController::class, 'key'],
    'POST   /push/subscribe'         => [PushController::class, 'subscribe'],
    'POST   /push/unsubscribe'       => [PushController::class, 'unsubscribe'],
    'POST   /push/test'              => [PushController::class, 'test'],

    // Rewards & Recognition
    'GET    /rewards'                => [RewardsController::class, 'index'],
    'GET    /rewards/leaderboard'    => [RewardsController::class, 'leaderboard'],
    'POST   /rewards'                => [RewardsController::class, 'store'],
    'POST   /rewards/generate'       => [RewardsController::class, 'generate'],

    // Analytics
    'GET    /analytics/trend'              => [AnalyticsController::class, 'trend'],
    'GET    /analytics/lateness'           => [AnalyticsController::class, 'lateness'],
    'GET    /analytics/department-summary' => [AnalyticsController::class, 'departmentSummary'],
    'GET    /analytics/branch-comparison'  => [AnalyticsController::class, 'branchComparison'],
    'GET    /analytics/map-data'           => [AnalyticsController::class, 'mapData'],

    // Leave Calendar + export
    'GET    /leaves/calendar'     => [LeaveController::class, 'calendar'],
    'GET    /reports/export'      => [ReportController::class, 'export'],

    // Documents (expiring list)
    'GET    /documents/expiring'  => [DocumentController::class, 'expiring'],

    // Announcements
    'GET    /announcements'         => [AnnouncementController::class, 'index'],
    'POST   /announcements'         => [AnnouncementController::class, 'store'],

    // Payslips
    'GET    /payslips'              => [PayslipController::class, 'index'],
    'POST   /payslips'              => [PayslipController::class, 'store'],

    // Webhooks
    'GET    /webhooks'              => [WebhookController::class, 'index'],
    'POST   /webhooks'              => [WebhookController::class, 'store'],

    // Scheduled Reports
    'GET    /scheduled-reports'     => [ScheduledReportController::class, 'index'],
    'POST   /scheduled-reports'     => [ScheduledReportController::class, 'store'],

    // QR attendance token
    'GET    /attendance/qr-token'   => [AttendanceController::class, 'qrToken'],
    'POST   /attendance/qr-checkin' => [AttendanceController::class, 'qrCheckIn'],

    // Physical terminals — ingest is PUBLIC (authenticated by the ?t= secret, not a JWT)
    'POST   /devices/ingest'        => [DeviceController::class, 'ingest'],
    'GET    /devices'               => [DeviceController::class, 'index'],
    'POST   /devices'               => [DeviceController::class, 'store'],
    'GET    /device-events'         => [DeviceController::class, 'review'],

    // Super Admin — platform overview
    'GET  /super-admin/stats'         => [SuperAdminController::class, 'stats'],
    'GET  /super-admin/organizations' => [SuperAdminController::class, 'organizations'],
    'POST /super-admin/organizations' => [SuperAdminController::class, 'createOrg'],
];

// Dynamic route pattern matching with path params
function normalizeRoute(string $s): string {
    // Collapse any amount of whitespace between method and path to a single space
    return preg_replace('/\s+/', ' ', trim($s));
}

function matchRoute(string $method, string $uri, array $routes): ?array {
    $key = "$method $uri";   // already clean — one space, no padding

    // Exact match (normalize stored keys so alignment spaces don't matter)
    foreach ($routes as $pattern => $handler) {
        if (normalizeRoute($pattern) === $key) return [$handler, []];
    }

    // Parameterized match
    foreach ($routes as $pattern => $handler) {
        [$pm, $pp] = array_pad(explode(' ', normalizeRoute($pattern), 2), 2, '');
        if ($pm !== $method) continue;
        $regex = preg_replace('/\{[^}]+\}/', '([^/]+)', $pp);
        if (preg_match("#^$regex$#", $uri, $matches)) {
            array_shift($matches);
            return [$handler, $matches];
        }
    }
    return null;
}

// Add parameterized routes
$paramRoutes = [
    'GET    /employees/{id}'          => [EmployeeController::class, 'show'],
    'PUT    /employees/{id}'          => [EmployeeController::class, 'update'],
    'PATCH  /employees/{id}/toggle'   => [EmployeeController::class, 'toggleActive'],
    'POST   /employees/{id}/face'            => [EmployeeController::class, 'registerFace'],
    'GET    /employees/{id}/face-descriptor' => [EmployeeController::class, 'getFaceDescriptor'],
    'POST   /employees/{id}/transfer'        => [EmployeeController::class, 'transfer'],
    'GET    /employees/{id}/transfers'       => [EmployeeController::class, 'transferHistory'],
    'GET    /attendance/employee/{id}'=> [AttendanceController::class, 'employeeHistory'],
    'PATCH  /leaves/{id}/review'      => [LeaveController::class, 'review'],
    'GET    /leaves/balance/{id}'     => [LeaveController::class, 'balance'],
    'PUT    /branches/{id}'           => [BranchController::class, 'update'],
    'DELETE /branches/{id}'           => [BranchController::class, 'destroy'],
    'PUT    /departments/{id}'        => [DepartmentController::class, 'update'],
    'DELETE /departments/{id}'        => [DepartmentController::class, 'destroy'],
    'PUT    /shifts/{id}'             => [ShiftController::class, 'update'],
    'DELETE /shifts/{id}'             => [ShiftController::class, 'destroy'],

    // Attendance manual correction & location
    'PATCH  /attendance/{id}/correct'        => [AttendanceController::class, 'correct'],
    'GET    /attendance/{id}/location'       => [AttendanceController::class, 'location'],
    'PATCH  /attendance/{id}/flag-location'  => [AttendanceController::class, 'flagLocation'],

    // Leave cancel
    'PATCH  /leaves/{id}/cancel'      => [LeaveController::class, 'cancel'],

    // Employee supervisor & schedule
    'POST   /employees/{id}/resend-credentials'      => [EmployeeController::class, 'resendCredentials'],
    'PATCH  /employees/{id}/supervisor'              => [EmployeeController::class, 'assignSupervisor'],
    'GET    /employees/{id}/schedule'                => [EmployeeController::class, 'schedule'],
    'POST   /employees/{id}/schedule'                => [EmployeeController::class, 'addSchedule'],
    'DELETE /employees/{id}/schedule/{scheduleId}'   => [EmployeeController::class, 'removeSchedule'],

    // Geofence update/delete
    'PUT    /geofences/{id}'          => [GeofenceController::class, 'update'],
    'DELETE /geofences/{id}'          => [GeofenceController::class, 'destroy'],

    // Notification mark read
    'PATCH  /notifications/{id}/read' => [NotificationController::class, 'markRead'],

    // Holiday update/delete
    'PUT    /holidays/{id}'           => [HolidayController::class, 'update'],
    'DELETE /holidays/{id}'           => [HolidayController::class, 'destroy'],

    // Correction review
    'PATCH  /corrections/{id}/review' => [CorrectionController::class, 'review'],

    // Field attendance review / respond / cancel
    'PATCH  /field-attendance/{id}/review'  => [FieldAttendanceController::class, 'review'],
    'PATCH  /field-attendance/{id}/respond' => [FieldAttendanceController::class, 'respond'],
    'PATCH  /field-attendance/{id}/cancel'  => [FieldAttendanceController::class, 'cancel'],

    // Early clock-out review / cancel
    'PATCH  /early-checkout/{id}/review' => [EarlyCheckoutController::class, 'review'],
    'PATCH  /early-checkout/{id}/cancel' => [EarlyCheckoutController::class, 'cancel'],

    // Rewards review / delete
    'PATCH  /rewards/{id}/review'    => [RewardsController::class, 'review'],
    'DELETE /rewards/{id}'           => [RewardsController::class, 'destroy'],

    // Leave balances + entitlement management (org-wide, HR/admin/supervisor)
    'GET    /leaves/balances'               => [LeaveController::class, 'balances'],
    'GET    /leaves/dashboard'              => [LeaveController::class, 'dashboard'],
    'POST   /leaves/entitlements/bulk'      => [LeaveController::class, 'bulkEntitlement'],
    'POST   /leaves/entitlements/reset'     => [LeaveController::class, 'resetYear'],

    // Leave supervisor review & resubmit
    'GET    /leaves/team-queue'             => [LeaveController::class, 'teamQueue'],
    'PATCH  /leaves/{id}/supervisor-review' => [LeaveController::class, 'supervisorReview'],
    'PATCH  /leaves/{id}/resubmit'          => [LeaveController::class, 'resubmit'],

    // Leave entitlement per-employee (HR/admin)
    'PATCH  /leaves/entitlements/{id}'       => [LeaveController::class, 'setEntitlement'],
    'POST   /leaves/entitlements/reset/{id}' => [LeaveController::class, 'resetEmployee'],

    // Analytics per-employee
    'GET    /analytics/employee/{id}'  => [AnalyticsController::class, 'employeeSummary'],

    // Super Admin — per-org actions
    'GET   /super-admin/organizations/{id}'                    => [SuperAdminController::class, 'showOrg'],
    'PUT   /super-admin/organizations/{id}'                    => [SuperAdminController::class, 'updateOrg'],
    'PATCH /super-admin/organizations/{id}/toggle'             => [SuperAdminController::class, 'toggleOrg'],
    'POST  /super-admin/organizations/{id}/reset-credentials'  => [SuperAdminController::class, 'resetCredentials'],

    // Employee documents
    'GET    /employees/{id}/documents' => [DocumentController::class, 'index'],
    'POST   /employees/{id}/documents' => [DocumentController::class, 'store'],
    'DELETE /documents/{id}'           => [DocumentController::class, 'destroy'],
    'GET    /documents/{id}/download'  => [DocumentController::class, 'download'],

    // Announcements CRUD (parameterized)
    'PUT    /announcements/{id}'       => [AnnouncementController::class, 'update'],
    'DELETE /announcements/{id}'       => [AnnouncementController::class, 'destroy'],
    'POST   /announcements/{id}/read'  => [AnnouncementController::class, 'markRead'],

    // Payslip download/delete
    'GET    /payslips/{id}/download'   => [PayslipController::class, 'download'],
    'DELETE /payslips/{id}'            => [PayslipController::class, 'destroy'],

    // Webhook CRUD + test
    'PUT    /webhooks/{id}'            => [WebhookController::class, 'update'],
    'DELETE /webhooks/{id}'            => [WebhookController::class, 'destroy'],
    'POST   /webhooks/{id}/test'       => [WebhookController::class, 'test'],

    // Scheduled Report CRUD
    'PUT    /scheduled-reports/{id}'   => [ScheduledReportController::class, 'update'],
    'DELETE /scheduled-reports/{id}'   => [ScheduledReportController::class, 'destroy'],

    // Physical terminals
    'GET    /devices/{id}'                  => [DeviceController::class, 'show'],
    'PUT    /devices/{id}'                  => [DeviceController::class, 'update'],
    'DELETE /devices/{id}'                  => [DeviceController::class, 'destroy'],
    'POST   /devices/{id}/rotate-token'     => [DeviceController::class, 'rotateToken'],
    'GET    /devices/{id}/events'           => [DeviceController::class, 'events'],
    'POST   /device-events/{id}/reprocess'  => [DeviceController::class, 'reprocess'],
    'POST   /device-events/{id}/assign'     => [DeviceController::class, 'assign'],
    'GET    /device-events/{id}/snapshot'   => [DeviceController::class, 'snapshot'],
    'GET    /devices/{id}/reconciliation'   => [DeviceController::class, 'reconciliation'],
];

$allRoutes = array_merge($routes, $paramRoutes);

// Dispatch
try {
    $match = matchRoute($method, $uri, $allRoutes);

    if (!$match) {
        // Health check
        if ($uri === '/' || $uri === '/health') {
            Response::success(['status' => 'ok', 'version' => APP_VERSION, 'time' => date('c')], 'SmartAttend API');
        }
        Response::notFound("Endpoint [$method $uri] not found");
    }

    [$handler, $params] = $match;
    [$class, $method_name] = $handler;
    call_user_func_array([$class, $method_name], array_map('intval', $params));

} catch (\PDOException $e) {
    error_log('[SmartAttend DB Error] ' . $e->getMessage());
    Response::serverError(APP_DEBUG ? 'Database error: ' . $e->getMessage() : 'A database error occurred');
} catch (\Throwable $e) {
    error_log('[SmartAttend Error] ' . $e->getMessage() . ' in ' . $e->getFile() . ':' . $e->getLine());
    Response::serverError(APP_DEBUG ? $e->getMessage() : 'An unexpected error occurred');
}
