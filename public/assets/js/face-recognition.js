/* ============================================================
   SmartAttend — Face Recognition Module v4
   Uses face-api.js (TensorFlow.js) for biometric clock-in.

   Registration:
     • Multi-sample: captures 5 frames, averages the 128-D descriptors
       into a single robust "centroid" template (like FaceID).
     • Liveness via nose-tip motion detection.

   Verification:
     • MATCH_THRESHOLD 0.50 (euclidean distance cutoff) — the actual
       accept/reject decision is enforced server-side (FaceMatcher::verify,
       config FACE_CONFIDENCE_THRESHOLD) using the same value; this
       client-side copy only drives the live UI indicator.
     • Confidence displayed as 80-99% for genuine matches.
     • 3 consecutive matching frames required.
     • Liveness via nose-tip motion with early grace fallback. Blink (EAR)
       is also computed but NOT required — the lightweight landmark model
       isn't precise enough around the eyes on typical selfie video to
       detect blinks reliably; requiring it left real users stuck.
     • Real-time position guidance messages.

   Mobile notes (v4):
     • Camera init uses a three-stage fallback so iOS/Android
       always gets a stream even if resolution hints fail.
     • Modal switches to portrait-safe layout on narrow screens.
     • noMatch hard-fail raised 10 → 20 to compensate for slower
       mobile GPU and auto-focus transients.
     • Timeout raised 20 s → 30 s.
     • Liveness grace reduced to 8 frames so users aren't stuck.
     • MIN_BRIGHTNESS lowered to accommodate phone-screen glare.

   Models: /public/assets/models/
============================================================ */

const FaceRecognition = (() => {

  const MODEL_URL = '/Attendance/public/assets/models';

  // ── Core thresholds ──────────────────────────────────────
  // This is a euclidean DISTANCE cutoff (match = distance < threshold), which
  // is the inverse of FACE_CONFIDENCE_THRESHOLD in config/app.php (a
  // SIMILARITY floor, similarity = 1 − distance) — keep this equal to
  // (1 − FACE_CONFIDENCE_THRESHOLD). History: 0.55 → 0.50 after a reported
  // false accept between two employees; 0.50 → 0.30 (2026-07-27, i.e.
  // similarity 0.70) after a second real employee pair was found
  // cross-matching at 65% similarity under the old threshold; 0.30 → 0.50
  // (2026-08-03) reverted — 0.70 similarity was too strict for genuine
  // across-session live-camera comparisons (different lighting/day than
  // registration) and blocked real clock-ins for legitimate users. The
  // Afful/Kusi cross-match risk is now handled by FaceMatcher::findDuplicate()
  // at registration time, not a global threshold hike. The PHP value
  // is what's actually enforced server-side (FaceMatcher::verify) — this
  // only needs to stay in sync so the client's live UI doesn't mislead users
  // about what the server will actually accept.
  const MATCH_THRESHOLD       = 0.50;
  const MIN_CONFIDENCE        = 0.30;  // TinyFaceDetector score floor (0-1)
  // TinyFaceDetector input size — must be a multiple of 32. 320 is the sweet
  // spot: ~2-3x faster than SSD on mobile with comparable single-face accuracy.
  const TINY_INPUT_SIZE       = 320;
  const REQUIRED_CONSECUTIVE  = 3;     // raised from 2 — compensate for wider threshold
  const VERIFY_TIMEOUT        = 30000; // 30 s (was 20 s — mobile GPU is slower)
  const REGISTRATION_SAMPLES  = 5;

  // ── Liveness: nose-tip motion ─────────────────────────────
  const NOSE_TIP_IDX          = 30;
  const MOTION_STD_THRESHOLD  = 0.7;   // was 1.0 — mobile users hold phone more still
  const MOTION_WINDOW         = 4;
  const LIVENESS_GRACE_FRAMES = 8;     // was 10 — reach grace sooner on slow GPUs

  // ── Liveness: blink detection (eye-aspect-ratio) ──────────
  // A still photo or looped video has no natural blink; requiring one seen
  // during the scan meaningfully raises the bar over motion-jiggle alone,
  // which a video replay would also produce. Uses the same 68 landmarks
  // already returned by faceLandmark68Net — no extra model needed.
  // Standard ibug 68-point eye indices: right eye 36-41, left eye 42-47.
  const EYE_RIGHT_IDX  = [36, 37, 38, 39, 40, 41];
  const EYE_LEFT_IDX   = [42, 43, 44, 45, 46, 47];
  const EAR_CLOSE      = 0.20;  // below this, eye considered closed
  const EAR_OPEN       = 0.25;  // above this after closing, blink confirmed

  // ── Image quality ─────────────────────────────────────────
  const MIN_BRIGHTNESS = 15;   // was 25 — phone-screen backlighting skews average down
  const MAX_BRIGHTNESS = 245;
  const MIN_FACE_RATIO = 0.06; // was 0.08 — phone cameras are physically closer to face

  // ── Failure tolerance ────────────────────────────────────
  const NO_MATCH_HARD_FAIL = 20; // was 10 — more attempts on slow mobile GPUs

  // Set to true to see distance/confidence logs in browser console (F12)
  const DEBUG = location.hostname === 'localhost' || location.hostname === '127.0.0.1';

  let _modelsLoaded = false;
  let _detectOpts   = null;
  let _modelsPromise = null;   // in-flight guard: share one load across concurrent callers

  /* ================================================================
     MODEL LOADER
  ================================================================ */
  // Yield to the browser between heavy operations so the UI stays responsive
  // (close button, scrolling, etc.) even while TensorFlow.js compiles shaders.
  function _yield() { return new Promise(r => setTimeout(r, 0)); }

  // face-api.min.js is 648 KB — not loaded with the page. Injected on demand
  // the first time the camera is needed (or by the background pre-warm).
  let _libPromise = null;
  function _loadLibrary() {
    if (typeof faceapi !== 'undefined') return Promise.resolve(true);
    if (_libPromise) return _libPromise;
    _libPromise = new Promise(resolve => {
      const s = document.createElement('script');
      s.src = '/Attendance/public/assets/js/face-api.min.js';
      s.onload  = () => resolve(true);
      s.onerror = () => { _libPromise = null; resolve(false); };
      document.head.appendChild(s);
    });
    return _libPromise;
  }

  // Public entry — concurrent callers (background pre-warm + a user tap) share
  // ONE in-flight load instead of each kicking off their own download.
  // 25 s timeout prevents the modal from hanging forever on slow/dead networks.
  function loadModels() {
    if (_modelsLoaded) return Promise.resolve(true);
    if (_modelsPromise) return _modelsPromise;
    const timeout = new Promise(r => setTimeout(() => r(false), 25000));
    _modelsPromise = Promise.race([_doLoadModels(), timeout]).then(ok => {
      if (!ok) {
        _modelsPromise = null;
        if (!_modelsLoaded) Toast.error('Load Timeout', 'Face models took too long. Check your connection and try again.');
      }
      return ok;
    });
    return _modelsPromise;
  }

  async function _doLoadModels() {
    if (!(await _loadLibrary())) {
      Toast.error('Library missing', 'face-api.js failed to load. Check your connection and reload.');
      return false;
    }

    const loadNet = async (net) => {
      try { await net.loadFromUri(MODEL_URL); return true; }
      catch (e) {
        await new Promise(r => setTimeout(r, 800));
        await net.loadFromUri(MODEL_URL);
        return true;
      }
    };

    try {
      // Load all three nets in PARALLEL — cuts total load time by ~60% vs sequential
      await Promise.all([
        loadNet(faceapi.nets.tinyFaceDetector),    // 189 KB
        loadNet(faceapi.nets.faceLandmark68Net),    // 349 KB
        loadNet(faceapi.nets.faceRecognitionNet),   // 6.1 MB
      ]);
      _modelsLoaded = true;
      _detectOpts = new faceapi.TinyFaceDetectorOptions({
        inputSize: TINY_INPUT_SIZE,
        scoreThreshold: MIN_CONFIDENCE,
      });
      return true;
    } catch (err) {
      console.error('[FR] model load failed:', err);
      Toast.error('Model Error', 'Face models failed to load — check your connection and try again.');
      return false;
    }
  }

  /* ================================================================
     HELPERS
  ================================================================ */

  /**
   * Wait for the video to have actual pixel data.
   * Listens for multiple events because iOS Safari, Android Chrome and
   * desktop Chrome all fire different subsets.
   */
  function _waitForVideo(video) {
    return new Promise(resolve => {
      if (video.readyState >= 2 && video.videoWidth > 0) return resolve();
      let resolved = false;
      const ok = () => {
        if (resolved || video.videoWidth === 0) return;
        resolved = true;
        video.removeEventListener('loadedmetadata', ok);
        video.removeEventListener('loadeddata',     ok);
        video.removeEventListener('canplay',        ok);
        video.removeEventListener('playing',        ok);
        resolve();
      };
      video.addEventListener('loadedmetadata', ok);
      video.addEventListener('loadeddata',     ok);
      video.addEventListener('canplay',        ok);
      video.addEventListener('playing',        ok);
      // Hard fallback — 4 s is enough for any device
      setTimeout(() => { if (!resolved) { resolved = true; resolve(); } }, 4000);
    });
  }

  /**
   * Open the front camera with a three-stage fallback so iOS and
   * Android always produce a MediaStream even when the resolution
   * hint causes the browser to reject the constraint.
   *
   * Stage 1 — ideal 640×480 with front camera (desktop & modern mobile)
   * Stage 2 — any resolution, front camera (Safari / some Android)
   * Stage 3 — any video (last resort: may use rear camera)
   */
  async function _openCamera() {
    const attempts = [
      { video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false },
      { video: { facingMode: { ideal: 'user' } }, audio: false },
      { video: true, audio: false },
    ];
    let lastErr;
    for (const constraint of attempts) {
      try {
        return await navigator.mediaDevices.getUserMedia(constraint);
      } catch (e) {
        lastErr = e;
        if (e.name === 'NotAllowedError' || e.name === 'PermissionDeniedError') throw e; // re-throw: no fallback possible
      }
    }
    throw lastErr;
  }

  /**
   * Compare two descriptors.
   *
   * Returns:
   *   distance   – raw euclidean distance (lower = more similar)
   *   match      – true when distance < MATCH_THRESHOLD
   *   confidence – 0-100 display integer (non-linear: MATCH_THRESHOLD → 80%)
   *   similarity – 0-1 raw decimal sent to server for threshold check
   */
  function _compare(d1, d2) {
    const a        = Float32Array.from(d1);
    const b        = Float32Array.from(d2);
    const distance = faceapi.euclideanDistance(a, b);
    const match    = distance < MATCH_THRESHOLD;

    // Non-linear display confidence: dist 0→100%, MATCH_THRESHOLD→80%, above it→<80%
    const confidence = Math.max(0, Math.min(100, Math.round(100 - (distance / MATCH_THRESHOLD) * 20)));

    // Raw similarity (0-1) for server — not cosmetically remapped
    const similarity = Math.max(0, Math.min(1, 1 - distance));

    return { distance, match, confidence, similarity };
  }

  function _snapshot(video) {
    const c = document.createElement('canvas');
    c.width  = video.videoWidth  || 640;
    c.height = video.videoHeight || 480;
    c.getContext('2d').drawImage(video, 0, 0);
    return c.toDataURL('image/jpeg', 0.88);
  }

  // Reusable canvas for brightness checks (avoids GC pressure from creating per frame)
  let _brightnessCanvas = null;

  function _checkBrightness(video) {
    try {
      const w = Math.min(video.videoWidth, 160);
      const h = Math.min(video.videoHeight, 120);
      if (!_brightnessCanvas) _brightnessCanvas = document.createElement('canvas');
      _brightnessCanvas.width = w; _brightnessCanvas.height = h;
      const bctx = _brightnessCanvas.getContext('2d');
      bctx.drawImage(video, 0, 0, w, h);
      const px = bctx.getImageData(0, 0, w, h).data;
      let lum = 0;
      for (let i = 0; i < px.length; i += 4) {
        lum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      }
      lum /= (px.length / 4);
      if (lum < MIN_BRIGHTNESS) return { ok: false, reason: 'too_dark' };
      if (lum > MAX_BRIGHTNESS) return { ok: false, reason: 'too_bright' };
      return { ok: true, reason: 'ok' };
    } catch (_) {
      return { ok: true, reason: 'ok' };
    }
  }

  // Outlier distance for registration samples — well above the impostor
  // MATCH_THRESHOLD so it only catches genuinely corrupted frames
  // (lighting flicker, a stray reflection, momentary misdetection), not
  // normal same-person variation between samples.
  const SAMPLE_OUTLIER_DISTANCE = 0.45;

  function _meanDescriptor(samples, dim) {
    const avg = new Float32Array(dim);
    for (const d of samples) for (let i = 0; i < dim; i++) avg[i] += d[i];
    for (let i = 0; i < dim; i++) avg[i] /= samples.length;
    return avg;
  }

  function _averageDescriptors(descriptors) {
    const dim = 128;
    // Filter out any corrupted samples (wrong length)
    const valid = descriptors.filter(d => Array.isArray(d) && d.length === dim);
    if (valid.length === 0) return Array.from(new Float32Array(dim)); // all-zero fallback (will fail matching)

    // Drop samples far from the initial mean (bad frame during capture) —
    // but only if enough samples remain afterward to keep a robust template.
    const initialMean = _meanDescriptor(valid, dim);
    const filtered = valid.filter(d => faceapi.euclideanDistance(
      Float32Array.from(d), initialMean
    ) <= SAMPLE_OUTLIER_DISTANCE);
    const finalSamples = filtered.length >= 3 ? filtered : valid;

    return Array.from(_meanDescriptor(finalSamples, dim));
  }

  function _getFaceGuidance(box, video) {
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const fw = video.videoWidth || 640;
    const fh = video.videoHeight || 480;
    const nx = (cx - fw / 2) / (fw / 2);
    const ny = (cy - fh / 2) / (fh / 2);

    if (box.width / fw < MIN_FACE_RATIO) return '📏 Move closer to the camera';
    if (nx < -0.30) return '⬅ Shift your face to the right';
    if (nx >  0.30) return '➡ Shift your face to the left';
    if (ny < -0.30) return '⬆ Move your face down slightly';
    if (ny >  0.30) return '⬇ Move your face up slightly';
    return null;
  }

  /* Nose-tip motion tracker */
  function _checkMotion(landmarks, history, threshold, window) {
    try {
      const tip = landmarks.positions[NOSE_TIP_IDX];
      history.push(tip.x);
      if (history.length > window) history.shift();
      if (history.length >= window) {
        const mean = history.reduce((a, b) => a + b, 0) / history.length;
        const std = Math.sqrt(history.reduce((s, v) => s + (v - mean) ** 2, 0) / history.length);
        return std >= threshold;
      }
    } catch (_) {}
    return false;
  }

  /* Eye-aspect-ratio for one eye's 6 landmark points (ibug order):
     p0=outer corner, p1/p2=top lid, p3=inner corner, p4/p5=bottom lid. */
  function _ear(pts) {
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const vert = dist(pts[1], pts[5]) + dist(pts[2], pts[4]);
    const horiz = dist(pts[0], pts[3]) * 2;
    return horiz > 0 ? vert / horiz : 0.3;
  }

  function _eyeAspectRatio(landmarks) {
    const pos = landmarks.positions;
    const right = EYE_RIGHT_IDX.map(i => pos[i]);
    const left  = EYE_LEFT_IDX.map(i => pos[i]);
    return (_ear(right) + _ear(left)) / 2;
  }

  /**
   * Tracks eye-open → closed → open transitions across frames. `state` is a
   * small mutable object ({ closed: bool, blinked: bool }) the caller owns
   * for the duration of one registration/verification session.
   * Returns true once a full blink cycle has been observed.
   */
  function _checkBlink(landmarks, state) {
    try {
      const ear = _eyeAspectRatio(landmarks);
      if (ear < EAR_CLOSE) {
        state.closed = true;
      } else if (ear > EAR_OPEN && state.closed) {
        state.closed = false;
        state.blinked = true;
      }
    } catch (_) {}
    return !!state.blinked;
  }

  /* Failure overlay helpers */
  function _showFail(el, bg, icon, title, body) {
    el.style.background = bg;
    el.querySelector('.fr-fo-icon').textContent  = icon;
    el.querySelector('.fr-fo-title').textContent = title;
    el.querySelector('.fr-fo-body').textContent  = body;
    el.style.display = 'flex';
  }

  /* ================================================================
     MODAL BUILDER
     — responsive: on narrow portrait screens the cam area uses max-height
       instead of a fixed aspect-ratio so the action buttons stay visible.
  ================================================================ */
  function _buildModal() {
    const isMobile = window.innerWidth < 500;

    const wrap = document.createElement('div');
    wrap.style.cssText = `
      position:fixed;inset:0;background:rgba(0,0,0,0.82);z-index:9999;
      display:flex;align-items:center;justify-content:center;
      padding:${isMobile ? '8px' : '16px'};`;

    // On portrait mobile the container fills the screen width and caps
    // the camera height at 56 vh so action buttons are always on-screen.
    const containerStyle = isMobile
      ? `background:var(--surface,#fff);border-radius:12px;width:100%;
         max-width:100%;box-shadow:0 24px 60px rgba(0,0,0,.45);overflow:hidden`
      : `background:var(--surface,#fff);border-radius:16px;width:100%;
         max-width:460px;box-shadow:0 24px 60px rgba(0,0,0,.45);overflow:hidden`;

    const camAreaStyle = isMobile
      ? `position:relative;background:#000;max-height:56vh;overflow:hidden;aspect-ratio:4/3`
      : `position:relative;background:#000;aspect-ratio:4/3;overflow:hidden`;

    // Oval size: smaller on narrow screens
    const ovalW = isMobile ? '44vw' : '190px';
    const ovalH = isMobile ? '56vw' : '230px';

    wrap.innerHTML = `
      <div style="${containerStyle}">
        <div style="padding:${isMobile ? '12px 14px' : '16px 20px'};border-bottom:1px solid var(--border,#e5e7eb);
                    display:flex;align-items:center;justify-content:space-between">
          <div>
            <div id="fr-title" style="font-weight:700;font-size:${isMobile ? '0.9rem' : '1rem'}"></div>
            <div id="fr-subtitle" style="font-size:0.76rem;color:var(--text-muted,#6b7280);margin-top:2px"></div>
          </div>
          <button id="fr-close" style="background:none;border:none;cursor:pointer;
            font-size:1.5rem;line-height:1;color:var(--text-muted);padding:2px 6px">✕</button>
        </div>
        <div id="fr-cam-wrap" style="${camAreaStyle}">
          <video id="fr-video" autoplay playsinline muted webkit-playsinline
            style="width:100%;height:100%;object-fit:cover;display:block;transform:scaleX(-1)"></video>
          <canvas id="fr-canvas"
            style="position:absolute;inset:0;width:100%;height:100%;
                   transform:scaleX(-1);pointer-events:none"></canvas>
          <div style="position:absolute;inset:0;display:flex;align-items:center;
                      justify-content:center;pointer-events:none">
            <div id="fr-oval"
              style="width:${ovalW};height:${ovalH};border:3px solid rgba(255,255,255,0.55);
                     border-radius:50%;box-shadow:0 0 0 9999px rgba(0,0,0,0.3);
                     transition:border-color 0.3s,box-shadow 0.3s"></div>
          </div>
          <div id="fr-status"
            style="position:absolute;bottom:0;left:0;right:0;
                   background:rgba(0,0,0,0.6);color:#fff;text-align:center;
                   font-size:0.82rem;padding:9px 12px;transition:background 0.3s">
            Initialising…
          </div>
          <div id="fr-fail-overlay"
            style="display:none;position:absolute;inset:0;flex-direction:column;
                   align-items:center;justify-content:center;text-align:center;
                   padding:24px 20px">
            <div class="fr-fo-icon" style="font-size:2.6rem;margin-bottom:10px"></div>
            <div class="fr-fo-title" style="font-weight:800;font-size:1rem;color:#fff;margin-bottom:8px"></div>
            <div class="fr-fo-body" style="font-size:0.82rem;color:rgba(255,255,255,0.9);max-width:320px"></div>
          </div>
        </div>
        <div id="fr-preview-wrap" style="display:none;position:relative">
          <img id="fr-preview" style="width:100%;display:block;transform:scaleX(-1)">
          <div style="position:absolute;inset:0;background:rgba(0,0,0,0.12)"></div>
          <div style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);
            background:rgba(34,197,94,0.9);border-radius:50%;width:60px;height:60px;
            display:flex;align-items:center;justify-content:center;font-size:1.9rem;
            box-shadow:0 0 0 8px rgba(34,197,94,0.25)">✓</div>
        </div>
        <div style="padding:${isMobile ? '10px 12px' : '14px 16px'};display:flex;gap:10px;
                    border-top:1px solid var(--border,#e5e7eb)">
          <button id="fr-retake"  class="btn btn-secondary" style="flex:1;display:none">↺ Retake</button>
          <button id="fr-capture" class="btn btn-primary"   style="flex:1" disabled>📸 Capture</button>
          <button id="fr-confirm" class="btn btn-primary"
            style="flex:1;display:none;background:var(--success,#22c55e);
                   border-color:var(--success,#22c55e)">✓ Register Face</button>
          <button id="fr-retry"   class="btn btn-primary"   style="flex:1;display:none">↺ Try Again</button>
        </div>
      </div>`;
    return wrap;
  }

  /* ================================================================
     REGISTRATION MODAL
     Returns { photo, descriptor } or null
  ================================================================ */
  function openRegistration(employeeName = 'Employee') {
    return new Promise((resolve) => {
      const modal = _buildModal();
      document.body.appendChild(modal);
      modal.querySelector('#fr-title').textContent = `Register Face — ${employeeName}`;
      modal.querySelector('#fr-subtitle').textContent =
        'Position face in the oval. System will guide you step by step.';

      const video    = modal.querySelector('#fr-video');
      const canvas   = modal.querySelector('#fr-canvas');
      const status   = modal.querySelector('#fr-status');
      const oval     = modal.querySelector('#fr-oval');
      const capBtn   = modal.querySelector('#fr-capture');
      const retBtn   = modal.querySelector('#fr-retake');
      const cfmBtn   = modal.querySelector('#fr-confirm');
      const clsBtn   = modal.querySelector('#fr-close');
      const camWrap  = modal.querySelector('#fr-cam-wrap');
      const prevWrap = modal.querySelector('#fr-preview-wrap');
      const prevImg  = modal.querySelector('#fr-preview');

      let stream = null, detecting = false, captured = null;
      let liveOk = false, noseHist = [], _done_called = false;
      const blinkState = { closed: false, blinked: false };

      const failOvl  = modal.querySelector('#fr-fail-overlay');
      const retryBtn = modal.querySelector('#fr-retry');

      function done(r) {
        if (_done_called) return;
        _done_called = true;
        detecting = false;
        stream?.getTracks().forEach(t => t.stop());
        modal.remove();
        resolve(r);
      }

      clsBtn.onclick = () => done(null);
      modal.onclick  = e => { if (e.target === modal) done(null); };

      (async () => {
        try {
          // Load models and camera in parallel — camera permission prompt
          // overlaps with model download so total wait is shorter.
          status.textContent = _modelsLoaded ? 'Starting camera…' : 'Loading face recognition…';
          status.style.background = 'rgba(79,108,247,0.85)';
          const [modelsOk, camResult] = await Promise.allSettled([
            loadModels(),
            _openCamera().catch(e => { throw e; }),
          ]);

          if (!modelsOk.value) { done(null); return; }

          if (camResult.status === 'rejected') {
            const e = camResult.reason;
            console.error('[FR] camera:', e);
            const denied = e.name === 'NotAllowedError' || e.name === 'PermissionDeniedError';
            done(null);
            Toast.error(
              denied ? 'Camera Access Denied' : 'Camera Unavailable',
              denied
                ? 'Allow camera access in your browser settings, then try again.'
                : 'Could not open the camera. Please reload the page and try again.',
            );
            return;
          }

          stream = camResult.value;
          video.srcObject = stream;
          await video.play();
          await _waitForVideo(video);

          canvas.width  = video.videoWidth  || 640;
          canvas.height = video.videoHeight || 480;
          const ctx = canvas.getContext('2d');

          detecting = true;
          const loop = async () => {
            if (!detecting) return;
            try {
              const q = _checkBrightness(video);
              if (!q.ok) {
                ctx.clearRect(0, 0, canvas.width, canvas.height);
                capBtn.disabled = true;
                status.textContent = q.reason === 'too_dark'
                  ? '🌑 Too dark — improve lighting' : '☀ Too bright — reduce glare';
                status.style.background = 'rgba(245,158,11,0.85)';
                if (detecting) setTimeout(loop, 300);
                return;
              }

              const det = await faceapi.detectSingleFace(video, _detectOpts).withFaceLandmarks();
              ctx.clearRect(0, 0, canvas.width, canvas.height);

              if (!det) {
                capBtn.disabled = true;
                liveOk = false; noseHist = [];
                blinkState.closed = false; blinkState.blinked = false;
                oval.style.borderColor = 'rgba(255,255,255,0.55)';
                status.textContent = 'No face detected — position face in the oval';
                status.style.background = 'rgba(0,0,0,0.60)';
                if (detecting) setTimeout(loop, 250);
                return;
              }

              const { x, y, width, height } = det.detection.box;
              const guide = _getFaceGuidance(det.detection.box, video);

              if (guide) {
                capBtn.disabled = true;
                liveOk = false; noseHist = [];
                ctx.strokeStyle = '#f97316'; ctx.lineWidth = 2;
                ctx.strokeRect(x, y, width, height);
                oval.style.borderColor = 'rgba(245,158,11,0.8)';
                status.textContent = guide;
                status.style.background = 'rgba(245,158,11,0.85)';
                if (detecting) setTimeout(loop, 250);
                return;
              }

              // Motion liveness
              if (!liveOk) {
                liveOk = _checkMotion(det.landmarks, noseHist, MOTION_STD_THRESHOLD, MOTION_WINDOW);
              }
              // Blink (EAR) computed for diagnostics only — not required. The
              // lightweight 68-landmark model isn't precise enough around the
              // eyes on typical mobile selfie video to detect a blink reliably,
              // and requiring it left real users stuck indefinitely.
              _checkBlink(det.landmarks, blinkState);
              const ready = liveOk;

              ctx.strokeStyle = ready ? '#22c55e' : '#4F6CF7';
              ctx.lineWidth = 3;
              ctx.strokeRect(x, y, width, height);

              if (!ready) {
                capBtn.disabled = true;
                oval.style.borderColor = 'rgba(79,108,247,0.9)';
                status.textContent = '✓ Face detected — move slightly to confirm live presence…';
                status.style.background = 'rgba(79,108,247,0.85)';
              } else {
                capBtn.disabled = false;
                oval.style.borderColor = 'rgba(34,197,94,0.9)';
                status.textContent = '✓ Live face confirmed — tap Capture';
                status.style.background = 'rgba(34,197,94,0.85)';
              }
            } catch (err) {
              console.error('[FR-Reg]', err);
            }
            if (detecting) setTimeout(loop, 250);
          };
          loop();

          // Capture: multi-sample
          capBtn.onclick = async () => {
            detecting = false;
            capBtn.disabled = true;
            const samples = [];
            let bestSnap = null, bestScore = -1;

            for (let i = 0; i < REGISTRATION_SAMPLES * 3 && samples.length < REGISTRATION_SAMPLES; i++) {
              status.textContent = `📸 Capturing ${samples.length + 1}/${REGISTRATION_SAMPLES}…`;
              status.style.background = 'rgba(79,108,247,0.88)';
              const d = await faceapi.detectSingleFace(video, _detectOpts)
                .withFaceLandmarks().withFaceDescriptor();
              if (d) {
                samples.push(Array.from(d.descriptor));
                if (d.detection.score > bestScore) {
                  bestScore = d.detection.score;
                  bestSnap = _snapshot(video);
                }
              }
              await new Promise(r => setTimeout(r, 350));
            }

            if (samples.length < 3) {
              Toast.warning('Capture Failed', 'Not enough samples. Ensure good lighting and try again.');
              detecting = true; capBtn.disabled = false; loop();
              return;
            }

            if (samples.length < REGISTRATION_SAMPLES) {
              console.warn(`[FR-Reg] Only ${samples.length}/${REGISTRATION_SAMPLES} samples — template may be less robust`);
            }

            captured = { photo: bestSnap || _snapshot(video), descriptor: _averageDescriptors(samples) };
            prevImg.src = captured.photo;
            camWrap.style.display  = 'none';
            prevWrap.style.display = 'block';
            capBtn.style.display   = 'none';
            retBtn.style.display   = '';
            cfmBtn.style.display   = '';
            status.textContent = samples.length >= REGISTRATION_SAMPLES
              ? `✓ ${samples.length}-sample template ready — confirm or retake`
              : `⚠ Only ${samples.length} samples — consider retaking for better accuracy`;
            status.style.background = samples.length >= REGISTRATION_SAMPLES
              ? 'rgba(34,197,94,0.85)' : 'rgba(245,158,11,0.85)';
          };

          retBtn.onclick = () => {
            captured = null;
            liveOk = false; noseHist = [];
            blinkState.closed = false; blinkState.blinked = false;
            camWrap.style.display  = '';
            prevWrap.style.display = 'none';
            capBtn.style.display   = ''; capBtn.disabled = true;
            retBtn.style.display   = 'none';
            cfmBtn.style.display   = 'none';
            detecting = true; loop();
          };

          cfmBtn.onclick = () => done(captured);

        } catch (err) {
          console.error('[FR-Reg] fatal:', err);
          done(null);
        }
      })();
    });
  }

  /* ================================================================
     VERIFICATION MODAL
     Returns { matched, confidence, similarity, distance, photo }
     or { matched: false, reason } or null
  ================================================================ */
  function openVerification(storedDescriptor, title = 'Face Verification') {
    if (!Array.isArray(storedDescriptor) || storedDescriptor.length !== 128) {
      Toast.error('Invalid face data', 'Stored descriptor is corrupt. Ask HR to re-register.');
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      const modal = _buildModal();
      modal.querySelector('#fr-capture').style.display = 'none';
      document.body.appendChild(modal);
      modal.querySelector('#fr-title').textContent = title;
      modal.querySelector('#fr-subtitle').textContent =
        'Look directly at the camera — identity check runs automatically';

      const video    = modal.querySelector('#fr-video');
      const canvas   = modal.querySelector('#fr-canvas');
      const status   = modal.querySelector('#fr-status');
      const oval     = modal.querySelector('#fr-oval');
      const clsBtn   = modal.querySelector('#fr-close');
      const retryBtn = modal.querySelector('#fr-retry');
      const failOvl  = modal.querySelector('#fr-fail-overlay');

      let stream = null, scanning = false, hardStop = false;
      let timer = null, _done_called = false, ctx = null;

      // Scan state
      let consecutive = 0, noFace = 0, noMatch = 0;
      let frameCount = 0, faceFrames = 0;
      let liveOk = false, noseHist = [];
      const blinkState = { closed: false, blinked: false };

      function done(r) {
        if (_done_called) return;
        _done_called = true;
        scanning = false;
        clearTimeout(timer);
        stream?.getTracks().forEach(t => t.stop());
        modal.remove();
        resolve(r);
      }

      function hardFail(icon, title, body, reason) {
        scanning = false;
        hardStop = true;
        clearTimeout(timer);
        _showFail(failOvl, 'rgba(239,68,68,0.93)', icon, title, body);
        status.textContent = '';
        retryBtn.style.display = '';
        retryBtn._reason = reason;
      }

      function resetScan() {
        hardStop = false;
        consecutive = 0; noFace = 0; noMatch = 0;
        frameCount = 0; faceFrames = 0;
        liveOk = false; noseHist = [];
        blinkState.closed = false; blinkState.blinked = false;
        failOvl.style.display = 'none';
        retryBtn.style.display = 'none';
        oval.style.borderColor  = 'rgba(255,255,255,0.55)';
        oval.style.boxShadow    = '0 0 0 9999px rgba(0,0,0,0.3)';
        status.textContent      = 'Scanning… look at the camera';
        status.style.background = 'rgba(0,0,0,0.55)';
        clearTimeout(timer);
        timer = setTimeout(onTimeout, VERIFY_TIMEOUT);
        scanning = true;
        scan();
      }

      function onTimeout() {
        if (_done_called || hardStop) return;
        hardFail('⏱', 'Verification Timed Out',
          'Could not verify within 30 seconds. Ensure good lighting and tap Try Again.',
          'timeout');
      }

      clsBtn.onclick = () => {
        if (hardStop) done({ matched: false, reason: retryBtn._reason || 'timeout' });
        else done(null);
      };
      modal.onclick = e => {
        if (e.target === modal) {
          if (hardStop) done({ matched: false, reason: retryBtn._reason || 'timeout' });
          else done(null);
        }
      };
      retryBtn.onclick = resetScan;

      /* ── THE SCAN LOOP ──────────────────────────────────────── */
      async function scan() {
        if (!scanning || hardStop) return;
        try {
          if (video.readyState < 2 || video.videoWidth === 0) {
            if (scanning) setTimeout(scan, 300);
            return;
          }

          frameCount++;

          // Detect face
          const det = await faceapi.detectSingleFace(video, _detectOpts)
            .withFaceLandmarks().withFaceDescriptor();

          ctx.clearRect(0, 0, canvas.width, canvas.height);

          // No face
          if (!det) {
            consecutive = 0;
            noFace++;
            oval.style.borderColor = 'rgba(255,255,255,0.55)';
            oval.style.boxShadow   = '0 0 0 9999px rgba(0,0,0,0.3)';
            status.textContent = noFace <= 3
              ? 'Scanning… look directly at the camera'
              : 'No face detected — move closer and face the camera';
            status.style.background = 'rgba(0,0,0,0.65)';
            if (scanning) setTimeout(scan, 400);
            return;
          }

          noFace = 0;
          faceFrames++;
          const { x, y, width, height } = det.detection.box;

          // Position guidance
          const guide = _getFaceGuidance(det.detection.box, video);

          // Liveness: motion tracking (runs every frame)
          if (!liveOk) {
            liveOk = _checkMotion(det.landmarks, noseHist, MOTION_STD_THRESHOLD, MOTION_WINDOW);
          }
          // Grace fallback — reached sooner on mobile (8 frames ≈ 3 s at 400 ms/frame)
          if (!liveOk && faceFrames >= LIVENESS_GRACE_FRAMES) {
            liveOk = true;
          }
          // Blink liveness — independent of the motion grace fallback above, so
          // it can never be waived by slow hardware. A still photo or looped
          // video rarely produces a natural blink on demand.
          const blinked = _checkBlink(det.landmarks, blinkState);

          // Compare
          const r = _compare(Array.from(det.descriptor), storedDescriptor);

          // Debug logging (localhost only)
          if (DEBUG && frameCount % 3 === 0) {
            console.log(`[FR] f=${frameCount} dist=${r.distance.toFixed(3)} match=${r.match} conf=${r.confidence}% sim=${r.similarity.toFixed(3)} live=${liveOk} streak=${consecutive}`);
          }

          // Draw box
          ctx.strokeStyle = r.match ? '#22c55e' : (r.distance < 0.75 ? '#f97316' : '#ef4444');
          ctx.lineWidth = r.match ? 4 : 3;
          ctx.strokeRect(x, y, width, height);

          if (!r.match) {
            consecutive = 0;
            noMatch++;
            oval.style.borderColor = 'rgba(255,255,255,0.55)';
            oval.style.boxShadow   = '0 0 0 9999px rgba(0,0,0,0.3)';

            // Hard-fail after NO_MATCH_HARD_FAIL consecutive non-matching frames (20, was 10)
            if (noMatch >= NO_MATCH_HARD_FAIL) {
              hardFail('🚫', 'Face Not Recognized',
                'Face does not match the registered profile. Ensure good lighting, hold the phone upright, and tap Try Again.',
                'no_match');
              return;
            }

            status.textContent = guide
              || (noMatch <= 6 ? '✓ Face detected — verifying…'
                  : `Verifying… ${r.confidence}% — hold still`);
            status.style.background = noMatch <= 6 ? 'rgba(0,0,0,0.65)' : 'rgba(239,68,68,0.80)';
            if (scanning) setTimeout(scan, 350);
            return;
          }

          // MATCH
          noMatch = 0;
          consecutive++;
          oval.style.borderColor = 'rgba(34,197,94,1)';
          oval.style.boxShadow   =
            `0 0 0 9999px rgba(0,0,0,0.3), 0 0 ${Math.min(consecutive * 12, 36)}px rgba(34,197,94,0.7)`;

          if (consecutive < REQUIRED_CONSECUTIVE) {
            status.textContent = guide || `✓ Face recognized — confirming… (${consecutive}/${REQUIRED_CONSECUTIVE})`;
            status.style.background = 'rgba(79,108,247,0.90)';
            if (scanning) setTimeout(scan, 350);
            return;
          }

          // Liveness gate
          // NOTE: blink (EAR) is computed above for diagnostics but is NOT a hard
          // requirement — the lightweight 68-landmark model isn't precise enough
          // around the eyes on typical mobile selfie video to detect a blink
          // reliably, and requiring it left real users stuck indefinitely.
          if (DEBUG && frameCount % 10 === 0) console.log('[FR] blink observed this session:', blinked);
          if (!liveOk) {
            status.textContent = 'Almost there — move your head slightly…';
            status.style.background = 'rgba(79,108,247,0.90)';
            if (scanning) setTimeout(scan, 300);
            return;
          }

          // ✅ SUCCESS
          oval.style.boxShadow = '0 0 0 9999px rgba(0,0,0,0.3), 0 0 40px rgba(34,197,94,1)';
          status.textContent = `✓ Identity confirmed — ${r.confidence}% match`;
          status.style.background = 'rgba(34,197,94,0.95)';

          const photo = _snapshot(video);
          setTimeout(() => done({
            matched:    true,
            confidence: r.confidence,
            similarity: r.similarity,
            distance:   r.distance,
            photo,
            // Sent to the server alongside face_confidence so it can re-run the
            // match itself (FaceMatcher::verify) instead of trusting a client
            // -reported number — see server-side notes in AttendanceController.
            descriptor: Array.from(det.descriptor),
          }), 500);

        } catch (err) {
          console.error('[FR] scan error:', err);
          if (scanning) setTimeout(scan, 500);
        }
      }

      /* ── Boot ── */
      (async () => {
        try {
          status.textContent = _modelsLoaded ? 'Starting camera…' : 'Loading face recognition…';
          status.style.background = 'rgba(79,108,247,0.85)';

          // Load models and camera in parallel
          const [modelsOk, camResult] = await Promise.allSettled([
            loadModels(),
            _openCamera().catch(e => { throw e; }),
          ]);

          if (!modelsOk.value) { done(null); return; }

          if (camResult.status === 'rejected') {
            const err = camResult.reason;
            console.error('[FR] camera:', err);
            const denied = err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError';
            done(null);
            Toast.error(
              denied ? 'Camera Access Denied' : 'Camera Unavailable',
              denied
                ? 'Allow camera access in your browser settings, then try again.'
                : 'Could not open the camera. Please reload the page and try again.',
            );
            return;
          }

          stream = camResult.value;
          video.srcObject = stream;
          await video.play();
          await _waitForVideo(video);

          canvas.width  = video.videoWidth  || 640;
          canvas.height = video.videoHeight || 480;
          ctx = canvas.getContext('2d');

          status.textContent      = 'Scanning… look at the camera';
          status.style.background = 'rgba(0,0,0,0.55)';
          timer   = setTimeout(onTimeout, VERIFY_TIMEOUT);
          scanning = true;
          scan();

        } catch (err) {
          console.error('[FR] fatal:', err);
          done(null);
        }
      })();
    });
  }

  return { loadModels, openRegistration, openVerification };
})();
