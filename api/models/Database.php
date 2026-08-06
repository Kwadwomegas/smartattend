<?php
// ============================================================
// SmartAttend — Database (PDO Singleton)
// ============================================================

class Database {

    private static ?PDO $instance = null;

    public static function getInstance(): PDO {
        if (self::$instance === null) {
            $dsn = sprintf(
                'mysql:host=%s;port=%s;dbname=%s;charset=%s',
                DB_HOST, DB_PORT, DB_NAME, DB_CHARSET
            );
            self::$instance = new PDO($dsn, DB_USER, DB_PASS, [
                PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES   => false,
                PDO::MYSQL_ATTR_FOUND_ROWS   => true,
            ]);
        }
        return self::$instance;
    }

    // Convenience shortcuts
    public static function query(string $sql, array $params = []): \PDOStatement {
        $stmt = self::getInstance()->prepare($sql);
        $stmt->execute($params);
        return $stmt;
    }

    public static function fetchOne(string $sql, array $params = []): ?array {
        $row = self::query($sql, $params)->fetch();
        return $row ?: null;
    }

    public static function fetchAll(string $sql, array $params = []): array {
        return self::query($sql, $params)->fetchAll();
    }

    /**
     * Validate that a column name is safe for interpolation into SQL.
     * Only allows alphanumeric + underscore, must start with letter or underscore.
     */
    private static function _safeCol(string $col): string {
        if (!preg_match('/^[a-zA-Z_][a-zA-Z0-9_]*$/', $col)) {
            throw new \InvalidArgumentException("Invalid column name: {$col}");
        }
        return "`{$col}`";
    }

    public static function insert(string $table, array $data): int {
        $cols         = implode(', ', array_map([self::class, '_safeCol'], array_keys($data)));
        $placeholders = implode(', ', array_fill(0, count($data), '?'));
        self::query("INSERT INTO `$table` ($cols) VALUES ($placeholders)", array_values($data));
        return (int) self::getInstance()->lastInsertId();
    }

    public static function update(string $table, array $data, string $where, array $whereParams = []): int {
        $set  = implode(', ', array_map(fn($k) => self::_safeCol($k) . " = ?", array_keys($data)));
        $stmt = self::query("UPDATE `$table` SET $set WHERE $where", [...array_values($data), ...$whereParams]);
        return $stmt->rowCount();
    }

    public static function beginTransaction(): void { self::getInstance()->beginTransaction(); }
    public static function commit(): void           { self::getInstance()->commit(); }
    public static function rollback(): void         { self::getInstance()->rollBack(); }

    /**
     * Generate a RFC 4122 v4 UUID using PHP's CSPRNG.
     * Avoids a `SELECT UUID()` database round-trip on every INSERT.
     */
    public static function uuid(): string {
        $b    = random_bytes(16);
        $b[6] = chr(ord($b[6]) & 0x0f | 0x40); // version 4
        $b[8] = chr(ord($b[8]) & 0x3f | 0x80); // variant bits RFC 4122
        $hex  = bin2hex($b);
        return sprintf(
            '%s-%s-%s-%s-%s',
            substr($hex,  0, 8),
            substr($hex,  8, 4),
            substr($hex, 12, 4),
            substr($hex, 16, 4),
            substr($hex, 20, 12)
        );
    }
}
