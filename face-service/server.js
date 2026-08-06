// ============================================================
// SmartAttend — Face Descriptor Service
// ------------------------------------------------------------
// Stateless computer-vision utility for the native mobile app.
// Runs the EXACT SAME face-api.js models (tiny_face_detector,
// face_landmark_68, face_recognition) already served to the web
// app from public/assets/models/ — so descriptors computed here
// live in the same embedding space as ones registered via the
// browser, and are directly comparable by FaceMatcher.php.
//
// This service does NOT touch the database, does NOT authenticate
// users, and makes NO business decisions (accept/reject clock-in
// is still decided by FaceMatcher::verify() in PHP, unchanged).
// It only turns photos into descriptors. The mobile app calls this
// first, then submits the resulting descriptor to the existing
// PHP endpoints exactly as the web app does.
// ============================================================

// Last-resort safety net — every route already has its own try/catch, but a
// bug in a dependency or middleware must still never kill the process; this
// only logs and keeps serving other requests.
process.on('uncaughtException', (err) => console.error('[face-service] uncaughtException:', err));
process.on('unhandledRejection', (err) => console.error('[face-service] unhandledRejection:', err));

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const faceapi = require('face-api.js');
const { Canvas, Image, ImageData, createCanvas, loadImage } = require('canvas');

faceapi.env.monkeyPatch({ Canvas, Image, ImageData });

// ── Config (auto-generated shared secret, never hardcoded) ─────────────
const ENV_FILE = path.join(__dirname, '.env');
function loadOrCreateEnv() {
  let env = {};
  if (fs.existsSync(ENV_FILE)) {
    for (const line of fs.readFileSync(ENV_FILE, 'utf8').split('\n')) {
      const m = line.match(/^([A-Z_]+)=(.*)$/);
      if (m) env[m[1]] = m[2].trim();
    }
  }
  let changed = false;
  if (!env.FACE_SERVICE_KEY) {
    env.FACE_SERVICE_KEY = crypto.randomBytes(32).toString('hex');
    changed = true;
  }
  if (!env.PORT) { env.PORT = '4001'; changed = true; }
  if (changed) {
    fs.writeFileSync(ENV_FILE, Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
    console.log(`[face-service] Generated .env at ${ENV_FILE}`);
    console.log('[face-service] Copy FACE_SERVICE_KEY into SmartAttendApp/src/constants/config.js');
  }
  return env;
}
const ENV = loadOrCreateEnv();

const MODEL_URL   = path.join(__dirname, '..', 'public', 'assets', 'models');
const MAX_IMAGES  = 5;
const MIN_IMAGES  = 2;
const DETECT_OPTS = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.3 });
// /verify (the live-scan poll) MUST use the same inputSize as /descriptor
// (registration and the burst check-in flow) — TinyFaceDetector's inputSize
// changes the resolution the face is detected at, which shifts the aligned
// crop fed into the recognition network and therefore the resulting
// descriptor, even for the exact same photo (measured ~6% similarity drift
// alone). Combined with a strict match threshold that's enough to cause
// genuine same-person rejections. A previous version used inputSize:160 here
// for speed — don't reintroduce that without re-validating against the
// threshold in use.
const VERIFY_DETECT_OPTS = DETECT_OPTS;
// Mirrors FACE_CONFIDENCE_THRESHOLD in config/app.php — used ONLY for this
// endpoint's live UI feedback (e.g. "face detected, confirming…"). The real
// accept/reject decision for an actual clock-in is still made server-side in
// PHP by FaceMatcher::verify(), independently, against the stored descriptor.
// 0.70 (raised 2026-07-27 from 0.50 after two real employees were found
// cross-matching at 65% similarity under the old threshold) — reverted back
// to 0.50 on 2026-08-03 after 0.70 blocked genuine live-camera clock-ins
// (across-session variance is naturally higher than same-session test data
// predicted). Must stay equal to FACE_CONFIDENCE_THRESHOLD in config/app.php.
const VERIFY_MATCH_THRESHOLD = 0.50;

// Outlier rejection for multi-frame averaging — same rationale/threshold as
// the web client's registration code (face-recognition.js): well above the
// impostor match threshold, only catches a genuinely bad frame.
const SAMPLE_OUTLIER_DISTANCE = 0.45;
// A frame is rejected as "same position, no natural movement" contributor if
// motion is measured relative to face size (scale-invariant, unlike a fixed
// pixel threshold — mobile photos vary wildly in resolution).
const LIVENESS_MOTION_RATIO = 0.01; // nose-tip stdev must exceed 1% of face width

let modelsReady = false;

async function loadModels() {
  await faceapi.nets.tinyFaceDetector.loadFromDisk(MODEL_URL);
  await faceapi.nets.faceLandmark68Net.loadFromDisk(MODEL_URL);
  await faceapi.nets.faceRecognitionNet.loadFromDisk(MODEL_URL);
  modelsReady = true;
  console.log('[face-service] Models loaded from', MODEL_URL);
}

function euclideanDistance(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return Math.sqrt(sum);
}

function meanDescriptor(samples) {
  const dim = samples[0].length;
  const avg = new Array(dim).fill(0);
  for (const s of samples) for (let i = 0; i < dim; i++) avg[i] += s[i];
  for (let i = 0; i < dim; i++) avg[i] /= samples.length;
  return avg;
}

function averageWithOutlierRejection(samples) {
  if (samples.length === 1) return samples[0];
  const initialMean = meanDescriptor(samples);
  const filtered = samples.filter(s => euclideanDistance(s, initialMean) <= SAMPLE_OUTLIER_DISTANCE);
  const finalSamples = filtered.length >= Math.min(2, samples.length) ? filtered : samples;
  return meanDescriptor(finalSamples);
}

/** Decode a data-URI or raw-base64 image string into a node-canvas Image. */
async function decodeImage(b64) {
  const clean = String(b64).replace(/^data:image\/\w+;base64,/, '');
  const buf = Buffer.from(clean, 'base64');
  return loadImage(buf);
}

// ── App ──────────────────────────────────────────────────────────────
const app = express();
app.use(express.json({ limit: '15mb' })); // a few multi-megapixel frames per burst

// Shared-secret auth. This is NOT a user-auth boundary (the service holds no
// user data) — it's a basic guard so this compute-heavy endpoint isn't left
// open to the internet as a free resource sink.
app.use((req, res, next) => {
  if (req.path === '/health') return next();
  const key = req.get('X-Face-Service-Key');
  if (!key || key !== ENV.FACE_SERVICE_KEY) {
    return res.status(401).json({ success: false, message: 'Invalid or missing service key' });
  }
  next();
});

app.get('/health', (req, res) => {
  res.json({ success: true, models_ready: modelsReady });
});

// POST /descriptor
// Body: { images: [base64, base64, ...] }  (2-5 frames from a short burst)
// Returns: { success, descriptor, liveness_ok, best_photo, frames_used, avg_score }
app.post('/descriptor', async (req, res) => {
  try {
    if (!modelsReady) {
      return res.status(503).json({ success: false, message: 'Models still loading, try again shortly' });
    }

    const images = Array.isArray(req.body?.images) ? req.body.images : [];
    if (images.length < MIN_IMAGES) {
      return res.status(422).json({ success: false, message: `At least ${MIN_IMAGES} frames are required` });
    }
    const frames = images.slice(0, MAX_IMAGES);

    const descriptors = [];
    const noseTips = [];   // [{x, y, faceWidth}] for scale-invariant motion liveness
    let bestScore = -1;
    let bestPhoto = null;
    let rejectedNoFace = 0;
    let rejectedMultiFace = 0;

    for (const raw of frames) {
      let img;
      try {
        img = await decodeImage(raw);
      } catch (e) {
        rejectedNoFace++;
        continue;
      }
      const canvas = createCanvas(img.width, img.height);
      canvas.getContext('2d').drawImage(img, 0, 0);

      // NOTE: the ALL-faces chain's descriptor method is plural
      // (withFaceDescriptors), unlike the single-face chain's
      // withFaceDescriptor() — mixing them up throws at call time.
      const all = await faceapi.detectAllFaces(canvas, DETECT_OPTS).withFaceLandmarks().withFaceDescriptors();
      if (all.length === 0) { rejectedNoFace++; continue; }
      if (all.length > 1) { rejectedMultiFace++; continue; }

      const result = all[0];
      descriptors.push(Array.from(result.descriptor));
      const nose = result.landmarks.positions[30];
      noseTips.push({ x: nose.x, y: nose.y, faceWidth: result.detection.box.width });

      if (result.detection.score > bestScore) {
        bestScore = result.detection.score;
        bestPhoto = `data:image/jpeg;base64,${canvas.toBuffer('image/jpeg', { quality: 0.88 }).toString('base64')}`;
      }
    }

    if (descriptors.length < MIN_IMAGES) {
      return res.status(422).json({
        success: false,
        message: 'Could not get a clear, single-face reading from enough frames. ' +
                  'Make sure only one face is in view with good lighting and try again.',
        frames_rejected_no_face: rejectedNoFace,
        frames_rejected_multi_face: rejectedMultiFace,
      });
    }

    // Motion liveness: nose-tip position should vary slightly across frames,
    // relative to face size (scale-invariant across arbitrary photo resolutions).
    let liveOk = false;
    if (noseTips.length >= 2) {
      const avgFaceWidth = noseTips.reduce((s, n) => s + n.faceWidth, 0) / noseTips.length;
      const xs = noseTips.map(n => n.x);
      const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
      const stdX = Math.sqrt(xs.reduce((s, v) => s + (v - meanX) ** 2, 0) / xs.length);
      liveOk = (stdX / avgFaceWidth) >= LIVENESS_MOTION_RATIO;
    }

    const descriptor = averageWithOutlierRejection(descriptors);

    res.json({
      success: true,
      descriptor,
      liveness_ok: liveOk,
      best_photo: bestPhoto,
      frames_used: descriptors.length,
      frames_submitted: frames.length,
      avg_detection_score: bestScore,
    });
  } catch (err) {
    // A single bad request must never take the whole service down — every
    // other in-flight/future request depends on this process staying up.
    console.error('[face-service] /descriptor error:', err);
    res.status(500).json({ success: false, message: 'Internal error processing images' });
  }
});

// POST /verify
// Body: { image: base64, stored_descriptor: [128 floats] }
// One-shot, single-frame check used by the mobile app's live-scan loop — the
// client polls this repeatedly (no capture button) while the camera is open,
// tracking consecutive matches and nose-tip motion across responses itself
// (the service is stateless; it does not remember previous polls).
// Returns: { success, face_found, matched, similarity, descriptor,
//            nose: {x,y,face_width}, photo }
app.post('/verify', async (req, res) => {
  try {
    if (!modelsReady) {
      return res.status(503).json({ success: false, message: 'Models still loading, try again shortly' });
    }

    const { image, stored_descriptor: stored } = req.body || {};
    if (!image) {
      return res.status(422).json({ success: false, message: 'image is required' });
    }
    if (!Array.isArray(stored) || stored.length !== 128) {
      return res.status(422).json({ success: false, message: 'stored_descriptor must be an array of 128 numbers' });
    }

    let img;
    try {
      img = await decodeImage(image);
    } catch (e) {
      return res.status(422).json({ success: false, message: 'Could not decode image' });
    }
    const canvas = createCanvas(img.width, img.height);
    canvas.getContext('2d').drawImage(img, 0, 0);

    const all = await faceapi.detectAllFaces(canvas, VERIFY_DETECT_OPTS).withFaceLandmarks().withFaceDescriptors();
    if (all.length === 0) {
      return res.json({ success: true, face_found: false, matched: false, message: 'No face detected' });
    }
    if (all.length > 1) {
      return res.json({ success: true, face_found: false, matched: false, message: 'Multiple faces detected' });
    }

    const result = all[0];
    const descriptor = Array.from(result.descriptor);
    const distance = euclideanDistance(descriptor, stored);
    const similarity = Math.max(0, Math.min(1, 1 - distance));
    const matched = similarity >= VERIFY_MATCH_THRESHOLD;
    const nose = result.landmarks.positions[30];

    res.json({
      success: true,
      face_found: true,
      matched,
      similarity,
      descriptor,
      nose: { x: nose.x, y: nose.y, face_width: result.detection.box.width },
      photo: `data:image/jpeg;base64,${canvas.toBuffer('image/jpeg', { quality: 0.85 }).toString('base64')}`,
    });
  } catch (err) {
    console.error('[face-service] /verify error:', err);
    res.status(500).json({ success: false, message: 'Internal error processing image' });
  }
});

app.use((err, req, res, next) => {
  console.error('[face-service] Unhandled error:', err);
  res.status(500).json({ success: false, message: 'Internal error processing images' });
});

loadModels()
  .then(() => {
    app.listen(ENV.PORT, () => {
      console.log(`[face-service] Listening on port ${ENV.PORT}`);
    });
  })
  .catch(err => {
    console.error('[face-service] FATAL — could not load models:', err);
    process.exit(1);
  });
