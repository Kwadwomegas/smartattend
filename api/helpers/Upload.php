<?php
// ============================================================
// SmartAttend — Upload Helper
// ============================================================

class Upload {

    /**
     * Decode a base64-encoded image, validate it, and save to disk.
     * Returns the relative path (e.g. 'uploads/faces/photo_123.jpg') or null on failure.
     */
    public static function savePhoto(string $base64, string $name, string $subdir = 'faces'): ?string {
        try {
            $data = preg_replace('/^data:image\/\w+;base64,/', '', $base64);
            $bin  = base64_decode($data, true);
            if (!$bin) return null;
            if (strlen($bin) > MAX_UPLOAD_SIZE) return null;

            // Verify decoded bytes are actually an image
            $imgInfo = @getimagesizefromstring($bin);
            if ($imgInfo === false) return null;

            // Defence-in-depth: never let a caller-supplied $name traverse paths
            // or smuggle separators into the filename.
            $name = preg_replace('/[^A-Za-z0-9._-]/', '', basename($name));
            if ($name === '') $name = 'img';
            $filename = $name . '_' . time() . '.jpg';
            $dirPath  = UPLOAD_PATH . $subdir . '/';
            if (!is_dir($dirPath)) @mkdir($dirPath, 0755, true);
            $path = $dirPath . $filename;
            file_put_contents($path, $bin);
            return "uploads/{$subdir}/" . $filename;
        } catch (\Throwable $e) {
            return null;
        }
    }
}
