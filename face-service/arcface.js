// ============================================================
// SmartAttend — ArcFace face engine (InsightFace buffalo_l)
// ------------------------------------------------------------
// det_10g.onnx   : SCRFD face detector → boxes + 5 landmarks
// w600k_r50.onnx : ArcFace ResNet-50 → 512-D identity embedding
//
// Embeddings are L2-normalised, so two faces are compared with a
// plain dot product (cosine similarity, −1…1). On this workforce's
// real check-in photos, same-person pairs scored 0.5–1.0 and
// different-person pairs −0.2–0.3 (benchmark 2026-12-09).
//
// Model weights are NOT in git (large, licence-restricted): they
// live in face-service/models/insightface/.
// ============================================================
const path = require('path');
const fs   = require('fs');
const ort  = require('onnxruntime-node');
const { createCanvas } = require('canvas');

const DIR       = path.join(__dirname, 'models', 'insightface');
const DET_SIZE  = 640;   // SCRFD input (square, letterboxed)
const DET_SCORE = 0.5;   // minimum face confidence
const NMS_IOU   = 0.4;
// Standard ArcFace 112×112 alignment targets: eye L, eye R, nose, mouth L, mouth R.
const DST = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];

let det = null, rec = null;

async function load() {
  for (const f of ['det_10g.onnx', 'w600k_r50.onnx']) {
    if (!fs.existsSync(path.join(DIR, f))) throw new Error(`ArcFace model missing: ${path.join(DIR, f)}`);
  }
  det = await ort.InferenceSession.create(path.join(DIR, 'det_10g.onnx'));
  rec = await ort.InferenceSession.create(path.join(DIR, 'w600k_r50.onnx'));
}
const ready = () => !!(det && rec);

/** Letterbox the image into DET_SIZE², return NCHW tensor (RGB, (x−127.5)/128) and the scale used. */
function detInput(img) {
  const scale = Math.min(DET_SIZE / img.width, DET_SIZE / img.height);
  const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
  const c = createCanvas(DET_SIZE, DET_SIZE), ctx = c.getContext('2d');
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, DET_SIZE, DET_SIZE);
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, DET_SIZE, DET_SIZE).data, n = DET_SIZE * DET_SIZE;
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) for (let ch = 0; ch < 3; ch++) out[ch * n + i] = (d[i * 4 + ch] - 127.5) / 128;
  return { tensor: new ort.Tensor('float32', out, [1, 3, DET_SIZE, DET_SIZE]), scale };
}

function iou(a, b) {
  const x1 = Math.max(a[0], b[0]), y1 = Math.max(a[1], b[1]), x2 = Math.min(a[2], b[2]), y2 = Math.min(a[3], b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter);
}

/** SCRFD: 3 strides × (scores, box distances, landmark offsets), 2 anchors per cell. */
async function detect(img) {
  const { tensor, scale } = detInput(img);
  const outs = await det.run({ [det.inputNames[0]]: tensor });
  const o = det.outputNames.map(n => outs[n].data);
  const faces = [];
  [8, 16, 32].forEach((stride, idx) => {
    const scores = o[idx], boxes = o[idx + 3], kps = o[idx + 6];
    const fw = DET_SIZE / stride;
    for (let i = 0; i < scores.length; i++) {
      if (scores[i] < DET_SCORE) continue;
      const cell = Math.floor(i / 2), cx = (cell % fw) * stride, cy = Math.floor(cell / fw) * stride;
      const box = [cx - boxes[i * 4] * stride, cy - boxes[i * 4 + 1] * stride, cx + boxes[i * 4 + 2] * stride, cy + boxes[i * 4 + 3] * stride].map(v => v / scale);
      const pts = [];
      for (let k = 0; k < 5; k++) pts.push([(cx + kps[i * 10 + k * 2] * stride) / scale, (cy + kps[i * 10 + k * 2 + 1] * stride) / scale]);
      faces.push({ score: scores[i], box, kps: pts });
    }
  });
  faces.sort((a, b) => b.score - a.score);
  const keep = [];
  for (const f of faces) if (keep.every(k => iou(k.box, f.box) <= NMS_IOU)) keep.push(f);
  return keep;
}

/** Least-squares similarity transform (rotation + uniform scale + shift) from landmarks to DST. */
function alignTransform(src) {
  let sx = 0, sy = 0, dx = 0, dy = 0;
  for (let i = 0; i < 5; i++) { sx += src[i][0]; sy += src[i][1]; dx += DST[i][0]; dy += DST[i][1]; }
  sx /= 5; sy /= 5; dx /= 5; dy /= 5;
  let n1 = 0, n2 = 0, den = 0;
  for (let i = 0; i < 5; i++) {
    const x = src[i][0] - sx, y = src[i][1] - sy, u = DST[i][0] - dx, v = DST[i][1] - dy;
    n1 += x * u + y * v; n2 += x * v - y * u; den += x * x + y * y;
  }
  const a = n1 / den, b = n2 / den;
  return { a, b, e: dx - (a * sx - b * sy), f: dy - (b * sx + a * sy) };
}

async function embed(img, kps) {
  const t = alignTransform(kps);
  const c = createCanvas(112, 112), ctx = c.getContext('2d');
  ctx.setTransform(t.a, t.b, -t.b, t.a, t.e, t.f);
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, 112, 112).data, out = new Float32Array(3 * 12544);
  for (let i = 0; i < 12544; i++) for (let ch = 0; ch < 3; ch++) out[ch * 12544 + i] = (d[i * 4 + ch] - 127.5) / 127.5;
  const r = await rec.run({ [rec.inputNames[0]]: new ort.Tensor('float32', out, [1, 3, 112, 112]) });
  const v = r[rec.outputNames[0]].data;
  let s = 0; for (const x of v) s += x * x; s = Math.sqrt(s);
  return Array.from(v, x => +(x / s).toFixed(6));
}

/**
 * Analyse one photo. Returns { faces, embedding|null, score, face_width }.
 * An embedding is only produced when exactly one face is in view — a second
 * face in the frame (someone holding up a colleague's photo, or two people)
 * is reported to the caller, which refuses it.
 */
async function analyze(img) {
  const found = await detect(img);
  if (found.length !== 1) return { faces: found.length, embedding: null };
  const f = found[0];
  return { faces: 1, embedding: await embed(img, f.kps), score: +f.score.toFixed(3), face_width: Math.round(f.box[2] - f.box[0]) };
}

module.exports = { load, ready, analyze };
