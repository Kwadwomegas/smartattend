<?php
// ============================================================
// SmartAttend — Application Configuration
// ============================================================

// ── .env loader ─────────────────────────────────────────────────────────────
// Loads variables from .env for ALL environments (CLI and Apache).
// Values already set via Apache SetEnv or system env take priority — .env
// only fills in what's missing (getenv() === false check on each key).
//
// File format (one KEY=VALUE per line, # for comments, spaces around = are OK):
//   JWT_SECRET = <hex>
//   CRON_SECRET = <hex>
//   MAIL_USERNAME = you@gmail.com
//   MAIL_PASSWORD = yourapppassword
//
// The .env file is in .gitignore and must never be committed.
$_envFile = __DIR__ . '/../.env';
if (is_readable($_envFile)) {
    foreach (file($_envFile, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $_line) {
        $_line = trim($_line);
        if ($_line === '' || $_line[0] === '#') continue;
        if (strpos($_line, '=') === false)      continue;
        [$_k, $_v] = array_map('trim', explode('=', $_line, 2));
        if ($_k !== '' && getenv($_k) === false) {
            putenv("{$_k}={$_v}");
        }
    }
}
unset($_envFile, $_line, $_k, $_v);
// ─────────────────────────────────────────────────────────────────────────────

define('APP_NAME',    'SmartAttend');
define('APP_VERSION', '1.0.0');
define('APP_ENV',     getenv('APP_ENV') ?: 'development'); // production | development
define('APP_DEBUG',   APP_ENV === 'development');
define('APP_URL',     getenv('APP_URL') ?: 'http://localhost/Attendance');
define('API_URL',     APP_URL . '/api');

// JWT
// ⚠  REQUIRED: Set JWT_SECRET in your environment before running.
//    Apache/XAMPP: add  SetEnv JWT_SECRET <random-256-bit-hex>  to httpd.conf
//    CLI (.env):   JWT_SECRET = <random-256-bit-hex>
$_jwtSecret = getenv('JWT_SECRET');
if (!$_jwtSecret) {
    // Dev-only auto-generate: create a persistent secret in the .env file so
    // developers don't need manual setup, but production MUST set it explicitly.
    $_envFile = __DIR__ . '/../.env';
    if (is_writable(dirname($_envFile))) {
        // Check if .env already has JWT_SECRET
        $_envContent = is_readable($_envFile) ? file_get_contents($_envFile) : '';
        if (strpos($_envContent, 'JWT_SECRET') === false) {
            $_autoSecret = bin2hex(random_bytes(32));
            file_put_contents($_envFile, "\nJWT_SECRET = {$_autoSecret}\n", FILE_APPEND);
            $_jwtSecret = $_autoSecret;
            error_log('[SmartAttend] Auto-generated JWT_SECRET and saved to .env');
        }
        unset($_envContent, $_autoSecret);
    }
    // Re-read from env in case .env loader picked it up
    if (!$_jwtSecret) $_jwtSecret = getenv('JWT_SECRET');
    // Final fallback — halt if still missing
    if (!$_jwtSecret) {
        error_log('[SmartAttend FATAL] JWT_SECRET is not set. Cannot start.');
        if (PHP_SAPI !== 'cli') {
            http_response_code(500);
            echo json_encode(['error' => 'Server misconfiguration: JWT_SECRET not set']);
        }
        exit(1);
    }
}
define('JWT_SECRET', $_jwtSecret);
unset($_jwtSecret, $_envFile);
define('JWT_EXPIRY',          3600);          // 1 hour (seconds)
define('JWT_REFRESH_EXPIRY',  604800);        // 7 days (seconds)
define('JWT_ALGORITHM',       'HS256');

// Session idle timeout — enforced server-side (AuthMiddleware, AuthController)
// independently of any client-side JS, so a session dies after this many
// seconds of no genuine user activity even if a bearer token is replayed
// directly against the API. Kept in sync with the client-side idle timer
// in public/assets/js/idle-timeout.js.
define('SESSION_IDLE_TIMEOUT', 900); // 15 minutes (seconds)

// Upload paths
define('UPLOAD_PATH',      __DIR__ . '/../uploads/');
define('UPLOAD_FACES',     UPLOAD_PATH . 'faces/');
define('UPLOAD_DOCUMENTS', UPLOAD_PATH . 'documents/');
define('MAX_UPLOAD_SIZE',  5 * 1024 * 1024);  // 5 MB

// Pagination
define('DEFAULT_PER_PAGE', 20);
define('MAX_PER_PAGE',    100);

// Face Recognition — ArcFace, computed on THIS server (api/helpers/FaceMatcher.php
// → face-service /embed). Score = cosine similarity of 512-D embeddings (−1…1).
// Benchmark on our own staff check-in photos (2026-12-09): same person 0.5–1.0,
// different people −0.2–0.3, nothing between 0.3 and 0.5. 0.40 sits in that gap.
// (The old face-api.js model, retired 2026-12, could not separate staff at all.)
define('FACE_CONFIDENCE_THRESHOLD', 0.40);
// Where the face service runs. Clock-ins are refused while it is down — the
// server is the only judge of a face, so there is nothing safe to fall back to.
define('FACE_SERVICE_URL', getenv('FACE_SERVICE_URL') ?: 'http://127.0.0.1:4001');

// Geofencing
define('DEFAULT_GEOFENCE_RADIUS', 100); // meters

// Rate Limiting
define('RATE_LIMIT_REQUESTS', 100);
define('RATE_LIMIT_WINDOW',   60);  // seconds

// Cron / Scheduled Tasks
// HTTP cron triggers are disabled when CRON_SECRET is not explicitly set.
$_cronSecret = getenv('CRON_SECRET');
if (!$_cronSecret) {
    // Auto-generate and persist to .env (same approach as JWT_SECRET)
    $_envFile = __DIR__ . '/../.env';
    if (is_writable(dirname($_envFile))) {
        $_envContent = is_readable($_envFile) ? file_get_contents($_envFile) : '';
        if (strpos($_envContent, 'CRON_SECRET') === false) {
            $_autoSecret = bin2hex(random_bytes(16));
            file_put_contents($_envFile, "\nCRON_SECRET = {$_autoSecret}\n", FILE_APPEND);
            $_cronSecret = $_autoSecret;
            error_log('[SmartAttend] Auto-generated CRON_SECRET and saved to .env');
        }
        unset($_envContent, $_autoSecret);
    }
    if (!$_cronSecret) $_cronSecret = getenv('CRON_SECRET');
    // If still unset, disable HTTP cron triggers (CLI still works without it)
    if (!$_cronSecret) {
        $_cronSecret = 'DISABLED-' . bin2hex(random_bytes(16));
        error_log('[SmartAttend] CRON_SECRET not set — HTTP cron triggers disabled. CLI cron still works.');
    }
}
define('CRON_SECRET', $_cronSecret);
unset($_cronSecret, $_envFile);

// ── Mail (SMTP) ─────────────────────────────────────────────────────────────
// Leave MAIL_HOST empty to disable outgoing email (credentials will be logged
// instead so you can copy them manually during development).
//
// Gmail example:
//   MAIL_HOST=smtp.gmail.com  MAIL_PORT=587  MAIL_ENCRYPTION=tls
//   MAIL_USERNAME=you@gmail.com  MAIL_PASSWORD=your-app-password
//
// Set via environment variables or replace the defaults below.
define('MAIL_HOST',         getenv('MAIL_HOST')         ?: 'smtp.gmail.com');
define('MAIL_PORT',         getenv('MAIL_PORT')         ?: 465);    // 465=SSL, 587=STARTTLS
// ⚠  NEVER hard-code real credentials here.
//    Set these via environment variables (Apache httpd.conf / .env):
//      SetEnv MAIL_USERNAME your@gmail.com
//      SetEnv MAIL_PASSWORD yourgmailapppassword   (spaces optional — stripped below)
define('MAIL_USERNAME',     getenv('MAIL_USERNAME') ?: '');
// Gmail app-passwords are shown with spaces but must be sent without them
define('MAIL_PASSWORD',     str_replace(' ', '', getenv('MAIL_PASSWORD') ?: ''));
define('MAIL_ENCRYPTION',   getenv('MAIL_ENCRYPTION')   ?: 'ssl');  // ssl | tls | none
define('MAIL_FROM_ADDRESS', getenv('MAIL_FROM_ADDRESS') ?: MAIL_USERNAME);
define('MAIL_FROM_NAME',    getenv('MAIL_FROM_NAME')    ?: APP_NAME);
// SSL verification: default true for security. Set MAIL_VERIFY_SSL=0 env var
// only on XAMPP/local dev where the CA bundle may not be configured.
define('MAIL_VERIFY_SSL', getenv('MAIL_VERIFY_SSL') !== '0');

// ── Web Push (VAPID) ─────────────────────────────────────────────────────────
// Browser notifications for presence checks. Keys live in .env (base64url):
//   VAPID_PUBLIC_KEY  — raw P-256 point, handed to browsers when they subscribe
//   VAPID_PRIVATE_KEY — the PEM private key, signs every push we send
// Push is simply off when they are missing.
define('VAPID_PUBLIC_KEY', getenv('VAPID_PUBLIC_KEY') ?: '');
define('VAPID_PRIVATE_KEY_PEM', ($_v = getenv('VAPID_PRIVATE_KEY'))
    ? (string)base64_decode(strtr($_v, '-_', '+/')) : '');
unset($_v);
// Push services contact this address if our pushes misbehave.
define('VAPID_SUBJECT', getenv('VAPID_SUBJECT') ?: 'mailto:' . (MAIL_FROM_ADDRESS ?: 'admin@smarterattend.com'));
// ────────────────────────────────────────────────────────────────────────────

// Timezone
define('APP_TIMEZONE', 'Africa/Accra');
date_default_timezone_set(APP_TIMEZONE);

// Cron token — lets the unattended scheduler call POST /presence/run-due
// (expire overdue presence checks + run anomaly scans) without a login.
// Override via env in production; this local default is fine for XAMPP dev.
define('CRON_TOKEN', getenv('CRON_TOKEN') ?: 'sa_cron_3f9b1c7a8e2d4655b0a1');

// Error handling
// IMPORTANT: display_errors is always OFF for the API layer — PHP warnings/notices
// must never appear in the HTTP response body (they break JSON parsing).
// The api/index.php entry-point enforces this with its own ini_set at the top.
// Errors are written to the PHP error log in all environments.
error_reporting(E_ALL);
ini_set('display_errors', '0');
ini_set('log_errors', '1');
