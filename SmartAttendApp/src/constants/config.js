// Server Configuration
// The backend is reached as <SERVER_URL>/api/index.php?_path=/route
// (the PHP API is a single front controller — there is no URL rewriting,
//  so requests must hit index.php directly with the route in ?_path=).
//
// SERVER_URL is the app root WITHOUT a trailing slash and WITHOUT /api.
// Users can override it at runtime via the Server Configuration screen.
// Public domain (Cloudflare Tunnel) — works on any network, valid HTTPS.
// Because this is the default, users do NOT need to touch Server Configuration;
// that screen remains only as an optional override for self-hosted servers.
export const DEFAULT_SERVER_URL = 'https://smarterattend.com/Attendance';

// Path from the server root to the API front controller.
export const API_ENTRY = '/api/index.php';

// Back-compat export (some modules import API_BASE_URL).
export const API_BASE_URL = `${DEFAULT_SERVER_URL}${API_ENTRY}`;

// Face Recognition
// The actual accept/reject decision for a real clock-in is made server-side
// in FaceMatcher::verify() (PHP). This constant is used by the live-scan
// screen's OWN local match decision (computed from descriptors the face
// service returns) — it must stay in sync with FACE_CONFIDENCE_THRESHOLD in
// config/app.php and VERIFY_MATCH_THRESHOLD in face-service/server.js.
// Raised from 0.55 to 0.70 after a measured cross-employee false-accept at
// 0.65 similarity, then reverted to 0.50 on 2026-08-03 after 0.70 blocked
// genuine across-session clock-ins on both mobile and web. The specific
// cross-match risk is handled via FaceMatcher::findDuplicate() at
// registration time instead of a global threshold hike.
export const FACE_MATCH_THRESHOLD = 0.50;
export const FACE_CONFIDENCE_MIN = 0.22;
export const FACE_REQUIRED_CONSECUTIVE = 3;
export const FACE_VERIFY_TIMEOUT = 30000;

// Face descriptor computation service — a stateless CV utility (see
// face-service/server.js) that runs the SAME face-api.js models as the web
// app, so descriptors it produces are directly comparable to ones already
// registered via the browser. It holds no user data and makes no
// accept/reject decisions; the key below only gates the compute-heavy
// endpoint against random internet abuse, and — since it ships inside the
// app bundle — is NOT a real secret boundary. Reachable at the same domain
// as the API, proxied by Apache (see deployment notes).
export const FACE_SERVICE_PATH = '/face-service';
// Must match face-service/.env's FACE_SERVICE_KEY on the server.
export const FACE_SERVICE_KEY = '4d35e7a273fa15a6fde2de346a1b836793e702a962a83bbc8f27020c26ad02f3';
export const FACE_BURST_FRAME_COUNT = 3;

// App
export const APP_NAME = 'SmartAttend';
export const APP_VERSION = '1.0.0';
