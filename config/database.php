<?php
// ============================================================
// SmartAttend — Database Configuration
// ============================================================

// Use 127.0.0.1 (not 'localhost'). On Windows, 'localhost' resolves to IPv6 ::1
// first while MySQL listens on IPv4, adding a ~2-second connect delay to EVERY
// request before it falls back to IPv4. Forcing the IPv4 literal avoids that.
define('DB_HOST',    getenv('DB_HOST')    ?: '127.0.0.1');
define('DB_PORT',    getenv('DB_PORT')    ?: '3306');
define('DB_NAME',    getenv('DB_NAME')    ?: 'smartattend');
define('DB_USER',    getenv('DB_USER')    ?: 'root');
define('DB_PASS',    getenv('DB_PASS')    ?: '');
define('DB_CHARSET', 'utf8mb4');
