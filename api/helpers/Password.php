<?php
// ============================================================
// SmartAttend — Password Helper
// ============================================================

class Password {

    /**
     * Generate a cryptographically random 12-character temporary password
     * that satisfies most complexity requirements (upper, lower, digit, symbol).
     */
    public static function generateTemp(): string {
        $upper   = 'ABCDEFGHJKLMNPQRSTUVWXYZ';   // no O, I (ambiguous)
        $lower   = 'abcdefghjkmnpqrstuvwxyz';     // no o, l
        $digits  = '23456789';                     // no 0, 1
        $symbols = '@#$!%&';
        $all     = $upper . $lower . $digits . $symbols;

        // Guarantee at least one character from each category
        $pass  = $upper[random_int(0, strlen($upper) - 1)];
        $pass .= $lower[random_int(0, strlen($lower) - 1)];
        $pass .= $digits[random_int(0, strlen($digits) - 1)];
        $pass .= $symbols[random_int(0, strlen($symbols) - 1)];

        // Fill the rest to 12 characters
        for ($i = 0; $i < 8; $i++) {
            $pass .= $all[random_int(0, strlen($all) - 1)];
        }

        // Fisher-Yates shuffle with CSPRNG
        $chars = str_split($pass);
        for ($i = count($chars) - 1; $i > 0; $i--) {
            $j = random_int(0, $i);
            [$chars[$i], $chars[$j]] = [$chars[$j], $chars[$i]];
        }
        return implode('', $chars);
    }
}
