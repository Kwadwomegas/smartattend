<?php
// ============================================================
// SmartAttend — PWA Icon Generator
// Run ONCE from the browser: http://localhost/Attendance/generate-icons.php
// Then DELETE this file.
// ============================================================

declare(strict_types=1);

if (!extension_loaded('gd')) {
    die('GD extension is not loaded. Enable it in php.ini: extension=gd');
}

$imgDir = __DIR__ . '/public/assets/img/';
if (!is_dir($imgDir)) {
    mkdir($imgDir, 0755, true);
}

$sizes = [72, 96, 128, 144, 152, 192, 384, 512];

// Brand colours
$PRIMARY_R = 79;  $PRIMARY_G = 108; $PRIMARY_B = 247; // #4F6CF7
$DARK_R    = 30;  $DARK_G    = 41;  $DARK_B    = 59;  // #1e293b

// Try Windows/Linux TTF fonts for crisp text
$fontCandidates = [
    'C:/Windows/Fonts/arialbd.ttf',       // Windows — Arial Bold
    'C:/Windows/Fonts/arial.ttf',         // Windows — Arial Regular
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf', // Linux
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',         // Linux alt
];
$fontPath = null;
foreach ($fontCandidates as $fp) {
    if (file_exists($fp)) { $fontPath = $fp; break; }
}

$results = [];

foreach ($sizes as $size) {
    // ── Canvas ──────────────────────────────────────────────────────────────
    $img = imagecreatetruecolor($size, $size);
    imageantialias($img, true);
    imagesavealpha($img, true);

    // Colours
    $cPrimary = imagecolorallocate($img, $PRIMARY_R, $PRIMARY_G, $PRIMARY_B);
    $cWhite   = imagecolorallocate($img, 255, 255, 255);
    $cDark    = imagecolorallocate($img, $DARK_R, $DARK_G, $DARK_B);

    // ── Background (full square — required for maskable icons) ──────────────
    imagefill($img, 0, 0, $cPrimary);

    // ── Rounded-corner white card (inner shape) ──────────────────────────────
    // Draw rounded rectangle using filled ellipses + rectangles
    $pad  = (int)($size * 0.15);       // 15% padding
    $r    = (int)($size * 0.10);       // corner radius
    $x1   = $pad; $y1 = $pad;
    $x2   = $size - $pad; $y2 = $size - $pad;

    // Fill main rectangle body
    imagefilledrectangle($img, $x1 + $r, $y1,       $x2 - $r, $y2,       $cWhite);
    imagefilledrectangle($img, $x1,      $y1 + $r,  $x2,      $y2 - $r,  $cWhite);
    // Rounded corners
    imagefilledellipse($img, $x1 + $r, $y1 + $r, $r * 2, $r * 2, $cWhite);
    imagefilledellipse($img, $x2 - $r, $y1 + $r, $r * 2, $r * 2, $cWhite);
    imagefilledellipse($img, $x1 + $r, $y2 - $r, $r * 2, $r * 2, $cWhite);
    imagefilledellipse($img, $x2 - $r, $y2 - $r, $r * 2, $r * 2, $cWhite);

    // ── "SA" text ────────────────────────────────────────────────────────────
    $cx = $size / 2;
    $cy = $size / 2;

    if ($fontPath && function_exists('imagettftext')) {
        // Use proper TTF font
        $fontSize = $size * 0.22;
        $bbox     = imagettfbbox((float)$fontSize, 0, $fontPath, 'SA');
        $textW    = abs($bbox[4] - $bbox[0]);
        $textH    = abs($bbox[5] - $bbox[1]);
        $tx       = (int)($cx - $textW / 2);
        $ty       = (int)($cy + $textH / 2);
        imagettftext($img, (float)$fontSize, 0, $tx, $ty, $cPrimary, $fontPath, 'SA');
    } else {
        // Fallback: built-in GD font (pixelated but functional)
        $font  = 5;
        $textW = imagefontwidth($font) * 2;
        $textH = imagefontheight($font);
        $tx    = (int)($cx - $textW / 2);
        $ty    = (int)($cy - $textH / 2);
        imagestring($img, $font, $tx, $ty, 'SA', $cPrimary);
    }

    // ── Save ─────────────────────────────────────────────────────────────────
    $path = $imgDir . "icon-{$size}.png";
    imagepng($img, $path, 6); // compression level 6 (balanced)
    imagedestroy($img);

    $results[] = ['size' => $size, 'path' => $path, 'ok' => file_exists($path)];
}

// ── HTML Output ──────────────────────────────────────────────────────────────
header('Content-Type: text/html; charset=utf-8');
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>SmartAttend — Icon Generator</title>
  <style>
    body { font-family: system-ui, sans-serif; background:#f1f5f9; padding:32px; color:#1e293b; }
    h1   { font-size:1.4rem; margin-bottom:4px; }
    p    { color:#64748b; margin-bottom:24px; }
    .grid{ display:flex; gap:16px; flex-wrap:wrap; }
    .item{ background:#fff; border-radius:12px; padding:16px; text-align:center; box-shadow:0 2px 8px rgba(0,0,0,.08); }
    .item img { display:block; margin:0 auto 8px; border-radius:8px; image-rendering:pixelated; }
    .item span{ font-size:0.8rem; color:#64748b; }
    .ok  { color:#16a34a; font-weight:600; }
    .warn{ color:#dc2626; font-weight:600; }
    .del { margin-top:32px; background:#fff; border:1px solid #fecaca; border-radius:12px; padding:20px;
           color:#991b1b; font-size:0.9rem; }
    code { background:#fee2e2; padding:2px 6px; border-radius:4px; font-size:0.85rem; }
  </style>
</head>
<body>
  <h1>SmartAttend PWA Icons</h1>
  <p>Icons generated in <code>public/assets/img/</code> — preview below.</p>

  <div class="grid">
    <?php foreach ($results as $r): ?>
      <div class="item">
        <img src="/Attendance/public/assets/img/icon-<?= $r['size'] ?>.png"
             width="<?= min($r['size'], 96) ?>" height="<?= min($r['size'], 96) ?>"
             alt="<?= $r['size'] ?>px icon">
        <span class="<?= $r['ok'] ? 'ok' : 'warn' ?>">
          <?= $r['ok'] ? '✓' : '✗' ?> <?= $r['size'] ?>×<?= $r['size'] ?>
        </span>
      </div>
    <?php endforeach; ?>
  </div>

  <div class="del">
    <strong>⚠ Security:</strong> Delete this file now that it has run.<br>
    Remove: <code>C:\xampp\htdocs\Attendance\generate-icons.php</code>
  </div>
</body>
</html>
