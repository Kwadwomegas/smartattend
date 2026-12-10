<?php
// ============================================================
// SmartAttend — One-off: carry registered faces over to ArcFace
// ============================================================
//
// Builds each registered employee's ArcFace template from the registration
// photo already on file (employees.face_data). Run once, after
// database/migrations/2026_12_arcface.sql, with the face service running.
//
//   php cron/migrate_face_arcface.php           report only, changes nothing
//   php cron/migrate_face_arcface.php --apply   write the templates
//
// An employee is NOT carried over (and must be registered again by HR) when:
//   • the registration photo is missing, or has no face / several faces, or
//   • the same face is registered on another account — we can't tell which
//     account is the real owner, so BOTH are sent back for re-registration.
// Command line only.
// ============================================================

declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

require_once __DIR__ . '/../config/app.php';
require_once __DIR__ . '/../config/database.php';
require_once __DIR__ . '/../api/models/Database.php';
require_once __DIR__ . '/../api/helpers/FaceMatcher.php';

$apply = in_array('--apply', $argv, true);
$root  = dirname(__DIR__);

$rows = Database::fetchAll(
    "SELECT id, organization_id, first_name, last_name, face_data, face_embedding, is_active
     FROM employees WHERE face_registered = 1 ORDER BY organization_id, id");

$byOrg = [];
foreach ($rows as $r) $byOrg[(int)$r['organization_id']][] = $r;

$ok = $redo = 0;
foreach ($byOrg as $orgId => $emps) {
    echo "\nOrganisation $orgId\n";
    $cands = [];   // id => ['emp' => row, 'photo' => dataUri, 'emb' => ?array, 'why' => ?string]
    foreach ($emps as $e) {
        $name = trim($e['first_name'] . ' ' . $e['last_name']);
        $c = ['emp' => $e, 'name' => $name, 'photo' => null, 'emb' => null, 'why' => null];
        $existing = json_decode((string)$e['face_embedding'], true);
        if (FaceMatcher::isEmbedding($existing)) {
            $c['emb'] = array_map('floatval', $existing);
            $c['already'] = true;
        } else {
            $path = (string)$e['face_data'];
            $file = $root . '/' . ltrim($path, '/');
            if (str_starts_with($path, 'data:image')) {
                $c['photo'] = $path;
            } elseif ($path !== '' && is_file($file) && !str_contains($path, '..')) {
                $c['photo'] = 'data:image/jpeg;base64,' . base64_encode((string)file_get_contents($file));
            } else {
                $c['why'] = 'registration photo missing';
            }
            if ($c['photo']) {
                $res = FaceMatcher::embedPhotos([$c['photo']]);
                if ($res === null) { fwrite(STDERR, "Face service is not running — start face-service first.\n"); exit(1); }
                if ($res[0]['faces'] === 0)      $c['why'] = 'no face found in registration photo';
                elseif ($res[0]['faces'] > 1)    $c['why'] = 'several faces in registration photo';
                else                             $c['emb'] = $res[0]['embedding'];
            }
        }
        $cands[(int)$e['id']] = $c;
    }

    // Same face on two accounts → neither is carried over.
    $ids = array_keys($cands);
    foreach ($ids as $i => $a) {
        foreach (array_slice($ids, $i + 1) as $b) {
            if (!$cands[$a]['emb'] || !$cands[$b]['emb']) continue;
            $s = FaceMatcher::cosine($cands[$a]['emb'], $cands[$b]['emb']);
            if ($s >= FACE_CONFIDENCE_THRESHOLD) {
                $pct = round($s * 100);
                $cands[$a]['why'] ??= "same face as #$b {$cands[$b]['name']} ($pct%)";
                $cands[$b]['why'] ??= "same face as #$a {$cands[$a]['name']} ($pct%)";
            }
        }
    }

    foreach ($cands as $id => $c) {
        $label = sprintf('  #%-4d %-28s', $id, $c['name'] . ($c['emp']['is_active'] ? '' : ' (inactive)'));
        if ($c['why'] === null) {
            $ok++;
            echo $label . (!empty($c['already']) ? "already on ArcFace\n" : "carried over\n");
            if ($apply && empty($c['already'])) {
                FaceMatcher::saveTemplate($id, $orgId, [
                    'embedding' => array_map(fn($x) => round($x, 6), $c['emb']),
                    'shas'      => [hash('sha256', base64_decode(preg_replace('/^data:image\/\w+;base64,/', '', $c['photo'])))],
                ], null);
            }
        } else {
            $redo++;
            echo $label . "MUST RE-REGISTER — {$c['why']}\n";
            if ($apply) {
                Database::update('employees', ['face_registered' => 0, 'face_embedding' => null, 'face_model' => null],
                    'id = ?', [$id]);
            }
        }
    }
}

echo "\n$ok carried over, $redo must be registered again by HR.\n";
echo $apply ? "Changes saved.\n" : "Report only — nothing changed. Run with --apply to save.\n";
