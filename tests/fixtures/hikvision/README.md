# Hikvision terminal event fixtures — SYNTHETIC, UNVERIFIED

These files are hand-written from Hikvision ISAPI documentation for the
DS-K1T342MFWX-E1 and have **not** been checked against the real terminal yet.
Replace them with real captures from `tools/device-capture/` (Phase 0) and fix
`DeviceEventService::normalize()` if any field differs.

| File | What it models |
|---|---|
| `push_face_pass.json` | HTTP-listening push, face verified (major 5 / minor 75) |
| `push_card_pass.json` | Card verified (minor 1) |
| `push_face_fail.json` | Face not matched (minor 76) — must be stored as `ignored` |
| `push_heartbeat.json` | Non-access push — only refreshes "last contact" |
| `acsevent_search.json` | Pull/backfill response from `/ISAPI/AccessControl/AcsEvent?format=json` |

Employee No `T-0001` is a placeholder; point it at a real staff ID before replaying:

    php scripts/device-replay.php --device=<id> --dry-run tests/fixtures/hikvision/acsevent_search.json
