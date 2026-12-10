// ============================================================
// SmartAttend — Face recognition service (ArcFace)
// ------------------------------------------------------------
// Turns photos into ArcFace identity embeddings for the PHP server
// (api/helpers/FaceMatcher.php), which makes every accept/reject
// decision. Holds no data and no users. Listens on 127.0.0.1 only —
// nothing outside this server needs to reach it.
// ============================================================

// Last-resort safety net — a bug in a dependency must never kill the process.
process.on('uncaughtException', (err) => console.error('[face-service] uncaughtException:', err));
process.on('unhandledRejection', (err) => console.error('[face-service] unhandledRejection:', err));

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { loadImage } = require('canvas');
const arcface = require('./arcface');

// ── Config (auto-generated shared secret, never hardcoded) ─────────────
const ENV_FILE = path.join(__dirname, '.env');
function loadOrCreateEnv() {
  const env = {};
  if (fs.existsSync(ENV_FILE)) {
    for (const line of fs.readFileSync(ENV_FILE, 'utf8').split('\n')) {
      const m = line.match(/^([A-Z_]+)=(.*)$/);
      if (m) env[m[1]] = m[2].trim();
    }
  }
  let changed = false;
  if (!env.FACE_SERVICE_KEY) { env.FACE_SERVICE_KEY = crypto.randomBytes(32).toString('hex'); changed = true; }
  if (!env.PORT) { env.PORT = '4001'; changed = true; }
  if (changed) {
    fs.writeFileSync(ENV_FILE, Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
    console.log(`[face-service] Generated .env at ${ENV_FILE} (PHP reads the key from there)`);
  }
  return env;
}
const ENV  = loadOrCreateEnv();
const HOST = ENV.HOST || '127.0.0.1';

/** Decode a data-URI or raw-base64 image string into a node-canvas Image. */
async function decodeImage(b64) {
  return loadImage(Buffer.from(String(b64).replace(/^data:image\/\w+;base64,/, ''), 'base64'));
}

// ── App ──────────────────────────────────────────────────────────────
const app = express();
app.use(express.json({ limit: '20mb' })); // up to 6 photos per request

// Shared-secret check: only the PHP server holds the key.
app.use((req, res, next) => {
  if (req.path === '/health') return next();
  const key = req.get('X-Face-Service-Key');
  if (!key || key !== ENV.FACE_SERVICE_KEY) {
    return res.status(401).json({ success: false, message: 'Invalid or missing service key' });
  }
  next();
});

app.get('/health', (req, res) => {
  res.json({ success: true, arcface_ready: arcface.ready() });
});

// POST /embed
// Body: { images: [base64, ...] } (1-6 photos)
// Returns: { success, model, results: [{ faces, embedding|null, score, face_width }] }
app.post('/embed', async (req, res) => {
  try {
    if (!arcface.ready()) return res.status(503).json({ success: false, message: 'Face model still loading, try again shortly' });
    const images = (req.body || {}).images;
    if (!Array.isArray(images) || images.length < 1 || images.length > 6) {
      return res.status(422).json({ success: false, message: 'images must be an array of 1-6 photos' });
    }
    const results = [];
    for (const b64 of images) {
      let img;
      try { img = await decodeImage(b64); } catch (e) { results.push({ faces: 0, embedding: null, error: 'decode' }); continue; }
      results.push(await arcface.analyze(img));
    }
    res.json({ success: true, model: 'arcface_r50', results });
  } catch (err) {
    console.error('[face-service] /embed error:', err);
    res.status(500).json({ success: false, message: 'Internal error processing images' });
  }
});

app.use((err, req, res, next) => {
  console.error('[face-service] Unhandled error:', err);
  res.status(500).json({ success: false, message: 'Internal error processing images' });
});

arcface.load()
  .then(() => {
    console.log('[face-service] ArcFace models loaded');
    app.listen(Number(ENV.PORT), HOST, () => console.log(`[face-service] Listening on ${HOST}:${ENV.PORT}`));
  })
  .catch(err => {
    console.error('[face-service] FATAL — could not load models:', err);
    process.exit(1);
  });
