// Encuadre y movimiento de los videos:
// - formato y recorte; movimiento de la cámara entre cuadros (similitud con descarte de atípicos) para estabilizar.
// - seguimiento de un punto: una muestra cada `step` segundos de TODO el video (it.track), con keyframes puestos a mano,
//   huecos interpolados y búsqueda por correlación de color en dos escalas. Se edita en editor.js.
// - clavar al centro: el punto queda fijo en el medio con un zoom constante; lo que falta en los bordes se completa
//   (espejo, desenfoque o negro).
import { clamp, median, even } from "./util.js";
import { readFrames } from "./media.js";
import { openFrames } from "./frames.js";
import { HUDCOLS } from "./catalog.js";

// fps de salida y <video> de la app (lo fija app.js): la grilla del seguimiento cae sobre los cuadros que se exportan
export const env = { fps: 30, video: null, fmt: "4:5", frame: null }; // frame: el cuadro que se está trackeando (si no, se ve el <video>)
export const SEEK = 0.001; // se busca apenas después del inicio de cada cuadro

export const MDEF = { tfrom: "last", tlost: "go", tgap: "smooth", tbox: 0.1, tsearch: 4, tmin: 0.55, trate: 15, interp: true, tsmooth: 0,
  lock: false, lockMax: 1.8, lockFill: "mirror", marker: false, mstyle: "reticle", trail: 1.2, mtext: "",
  stab: false, stabSmooth: 0.5, margin: 0.12, speed: 1, blend: 0 };
export const motionOf = it => (it.motion ||= JSON.parse(JSON.stringify(MDEF)));
export const pathSmooth = m => m.interp ? m.tsmooth : 0, gapMode = m => m.interp ? m.tgap : "hold";
const needsCam = m => !!m.stab;
export const analysisStep = (m, fps) => m.speed > 1 ? m.speed / fps : 1 / fps;
export function analysisKey(it, fps) { const m = motionOf(it); return JSON.stringify([it.trim[0].toFixed(3), it.trim[1].toFixed(3), analysisStep(m, fps).toFixed(4), m.lock && it.track ? trackOf(it).rev : 0]); }
export const analysisReady = (it, fps) => !!(it.analysis && it.analysis.key === analysisKey(it, fps));
export const analysisNeeded = (it, fps) => needsCam(motionOf(it)) && !analysisReady(it, fps);

// ---------- formato ----------
export const FORMATS = [["orig", "Original"], ["4:5", "4:5 feed"], ["1:1", "1:1"], ["9:16", "9:16 reels"], ["16:9", "16:9"]];
export const fmtRatio = (it, fmt) => fmt === "orig" ? it.w / it.h : { "4:5": 4 / 5, "1:1": 1, "9:16": 9 / 16, "16:9": 16 / 9 }[fmt];
export function cropRect(it, fmt) {
  const r = fmtRatio(it, fmt); let sw = it.w, sh = it.w / r; if (sh > it.h) { sh = it.h; sw = it.h * r; }
  sw /= it.crop.zoom; sh /= it.crop.zoom;
  return { sx: (it.w - sw) * it.crop.x, sy: (it.h - sh) * it.crop.y, sw, sh };
}
// tamaño de salida: lado corto 1080 (o 2160) en los formatos de Instagram; los videos hasta 1080p
export function outSize(it, fmt, size) {
  const rect = cropRect(it, fmt), r = rect.sw / rect.sh, short = Math.min(size, Math.round(Math.min(rect.sw, rect.sh)));
  let W, H; if (r >= 1) { H = short; W = short * r; } else { W = short; H = short / r; }
  if (fmt === "orig") { const k = Math.min(1, (size === 720 ? 1280 : size === 1080 ? 1920 : 3840) / Math.max(rect.sw, rect.sh)); W = rect.sw * k; H = rect.sh * k; }
  if (it.kind !== "img") { const k = Math.min(1, 1920 / Math.max(W, H)); W *= k; H *= k; }
  return [even(W), even(H)];
}

// ---------- análisis ----------
function grayOf(img, w, h, aw, ah, cv) {
  if (cv.width !== aw || cv.height !== ah) { cv.width = aw; cv.height = ah; }
  const x = cv.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0, aw, ah);
  const d = x.getImageData(0, 0, aw, ah).data, g = new Uint8Array(aw * ah);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
  const w2 = aw >> 1, h2 = ah >> 1, g2 = new Uint8Array(w2 * h2);
  for (let y = 0; y < h2; y++) for (let x2 = 0; x2 < w2; x2++) { const i = 2 * y * aw + 2 * x2; g2[y * w2 + x2] = (g[i] + g[i + 1] + g[i + aw] + g[i + aw + 1]) >> 2; }
  return { g, w: aw, h: ah, g2, w2, h2 };
}
function patch(img, w, h, cx, cy, r) {
  cx = Math.round(cx); cy = Math.round(cy); if (cx < r || cy < r || cx >= w - r || cy >= h - r) return null;
  const n = (2 * r + 1) * (2 * r + 1), p = new Float32Array(n); let s = 0, ss = 0, k = 0;
  for (let y = -r; y <= r; y++) { const o = (cy + y) * w + cx; for (let x = -r; x <= r; x++) { const v = img[o + x]; p[k++] = v; s += v; ss += v * v; } }
  const m = s / n, sd = Math.sqrt(Math.max(ss / n - m * m, 1e-6)); for (let i = 0; i < n; i++) p[i] = (p[i] - m) / sd;
  return { p, r, sd: sd / 255 };
}
function nccAt(P, img, w, h, cx, cy) {
  const r = P.r; if (cx < r || cy < r || cx >= w - r || cy >= h - r) return -2;
  const p = P.p, n = p.length; let s = 0, ss = 0, sp = 0, k = 0;
  for (let y = -r; y <= r; y++) { const o = (cy + y) * w + cx; for (let x = -r; x <= r; x++) { const v = img[o + x]; s += v; ss += v * v; sp += v * p[k++]; } }
  const m = s / n, va = ss / n - m * m; if (va < 1e-3) return -2;
  return sp / n / Math.sqrt(va);
}
function findPatch(T, F, x, y, R) {
  let bx = Math.round(x / 2), by = Math.round(y / 2), best = -2; const x2 = bx, y2 = by, R2 = Math.max(2, Math.ceil(R / 2));
  for (let dy = -R2; dy <= R2; dy++) for (let dx = -R2; dx <= R2; dx++) { const s = nccAt(T.p1, F.g2, F.w2, F.h2, x2 + dx, y2 + dy); if (s > best) { best = s; bx = x2 + dx; by = y2 + dy; } }
  const ox = bx * 2, oy = by * 2; let fx = ox, fy = oy; best = -2;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const s = nccAt(T.p0, F.g, F.w, F.h, ox + dx, oy + dy); if (s > best) { best = s; fx = ox + dx; fy = oy + dy; } }
  const at = (a, b) => nccAt(T.p0, F.g, F.w, F.h, a, b), l = at(fx - 1, fy), r = at(fx + 1, fy), u = at(fx, fy - 1), d = at(fx, fy + 1);
  let sx = 0, sy = 0; const dX = l - 2 * best + r, dY = u - 2 * best + d;
  if (l > -2 && r > -2 && dX < 0) sx = clamp(0.5 * (l - r) / dX, -0.5, 0.5); if (u > -2 && d > -2 && dY < 0) sy = clamp(0.5 * (u - d) / dY, -0.5, 0.5);
  return { x: fx + sx, y: fy + sy, score: best };
}
const makeTemplate = (F, x, y, r) => { const p0 = patch(F.g, F.w, F.h, x, y, r), p1 = patch(F.g2, F.w2, F.h2, x / 2, y / 2, r >> 1); return p0 && p1 ? { p0, p1 } : null; };
function frameMotion(A, B, pred, R) {
  const pts = [], nx = 7, ny = 6, r = 8;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = Math.round(A.w * (0.1 + 0.8 * i / (nx - 1))), y = Math.round(A.h * (0.1 + 0.8 * j / (ny - 1)));
    const T = makeTemplate(A, x, y, r); if (!T || T.p0.sd < 0.025) continue;
    const m = findPatch(T, B, x + pred[0], y + pred[1], R); if (m.score < 0.65) continue;
    pts.push([x, y, m.x, m.y]);
  }
  if (pts.length < 3) return { dx: pred[0] * 0.5, dy: pred[1] * 0.5, da: 0, ds: 0 };
  const ddx = pts.map(p => p[2] - p[0]), ddy = pts.map(p => p[3] - p[1]), mx = median(ddx), my = median(ddy);
  const res = pts.map((p, i) => Math.hypot(ddx[i] - mx, ddy[i] - my)), mad = median(res);
  const inl = pts.filter((p, i) => res[i] <= Math.max(1.5, 3 * mad));
  let dx = mx, dy = my, da = 0, ds = 0;
  if (inl.length >= 4) {
    const cx = A.w / 2, cy = A.h / 2; let ax = 0, ay = 0, bx = 0, by = 0;
    for (const p of inl) { ax += p[0] - cx; ay += p[1] - cy; bx += p[2] - cx; by += p[3] - cy; }
    ax /= inl.length; ay /= inl.length; bx /= inl.length; by /= inl.length;
    let sxx = 0, sxy = 0, nrm = 0;
    for (const p of inl) { const a0 = p[0] - cx - ax, a1 = p[1] - cy - ay, b0 = p[2] - cx - bx, b1 = p[3] - cy - by; sxx += a0 * b0 + a1 * b1; sxy += a0 * b1 - a1 * b0; nrm += a0 * a0 + a1 * a1; }
    if (nrm > 1) { const a = sxx / nrm, b = sxy / nrm, sc = Math.hypot(a, b), an = Math.atan2(b, a);
      if (Math.abs(an) < 0.12 && sc > 0.88 && sc < 1.12) { da = an; ds = Math.log(sc); dx = bx - (a * ax - b * ay); dy = by - (b * ax + a * ay); } }
  }
  return { dx, dy, da, ds };
}
// recorre el tramo en orden y guarda el movimiento de la cámara (el punto va aparte: ver "seguimiento de punto")
export async function analyze(it, fps, video, onp, cancelled) {
  const m = motionOf(it); if (!needsCam(m)) { it.analysis = null; return; }
  const key = analysisKey(it, fps); if (it.analysis && it.analysis.key === key) return;
  const step = analysisStep(m, fps), a0 = it.trim[0], a1 = it.trim[1], times = [];
  for (let t = a0; t < a1 - 1e-4; t += step) times.push(t);
  const N = times.length, short = N > 400 ? 240 : 360, sc = Math.min(1, short / Math.min(it.w, it.h)), aw = even(it.w * sc), ah = even(it.h * sc);
  const R = Math.round(clamp(14 + step * 180, 16, 64)), PA = m.lock ? trackA(it) : null, cv = document.createElement("canvas");
  const Tx = new Float32Array(N), Ty = new Float32Array(N), Ta = new Float32Array(N), Ts = new Float32Array(N);
  let prev = null, pred = [0, 0], k = 0;
  for await (const fr of readFrames(it, times, aw, ah, video)) {
    if (cancelled && cancelled()) throw new Error("cancelado");
    if (k >= N) break;
    const F = grayOf(fr.img, it.w, it.h, aw, ah, cv);
    if (prev) {
      if (PA) { const a = trackAt(PA, times[k - 1], 0), b = trackAt(PA, times[k], 0); pred = [(b.x - a.x) * sc, (b.y - a.y) * sc]; } // el punto ya dice cuánto se movió la imagen
      const mo = frameMotion(prev, F, pred, R); pred = [mo.dx, mo.dy]; Tx[k] = Tx[k - 1] + mo.dx; Ty[k] = Ty[k - 1] + mo.dy; Ta[k] = Ta[k - 1] + mo.da; Ts[k] = Ts[k - 1] + mo.ds;
    }
    prev = F; k++; onp && onp(k / N, k, N);
  }
  it.analysis = { key, times, step, sc, cam: { Tx, Ty, Ta, Ts }, cache: {} };
}
function gauss(a, sig) {
  if (sig < 0.3) return a; const n = a.length, o = new Float32Array(n), r = Math.ceil(sig * 3), w = [];
  for (let i = -r; i <= r; i++) w.push(Math.exp(-i * i / (2 * sig * sig)));
  // en los bordes se refleja la curva (reflexión impar) para que un paneo no se "atrase" al principio y al final
  const at = j => j < 0 ? 2 * a[0] - a[Math.min(n - 1, -j)] : j >= n ? 2 * a[n - 1] - a[Math.max(0, 2 * n - 2 - j)] : a[j];
  for (let k = 0; k < n; k++) { let s = 0, ws = 0; for (let i = -r; i <= r; i++) { s += at(k + i) * w[i + r]; ws += w[i + r]; } o[k] = s / ws; }
  return o;
}
function interp(A, arr, t) { const T = A.times, n = T.length; if (!n) return 0; if (t <= T[0]) return arr[0]; if (t >= T[n - 1]) return arr[n - 1];
  const f = (t - T[0]) / A.step, i = Math.min(n - 2, Math.floor(f)), u = f - i; return arr[i] + (arr[i + 1] - arr[i]) * u; }
const smoothed = (A, name, arr, sig) => { const k = name + ":" + sig.toFixed(2); return A.cache[k] || (A.cache[k] = gauss(arr, sig)); };
// posición del punto (coordenadas del original) en el tiempo t; smooth 0 = recorrido crudo
export function trackAt(A, t, smooth) {
  if (!A || !A.track) return null; const sig = smooth > 0 ? (0.05 + smooth * 1.2) / A.step : 0;
  return { x: interp(A, smoothed(A, "tx", A.track.x, sig), t) / A.sc, y: interp(A, smoothed(A, "ty", A.track.y, sig), t) / A.sc };
}
// corrección de cámara: diferencia entre el movimiento real y el suavizado
function camAt(A, t, smooth) {
  const c = A.cam, sig = 2 + smooth * 28;
  const sx = smoothed(A, "cx", c.Tx, sig), sy = smoothed(A, "cy", c.Ty, sig), sa = smoothed(A, "ca", c.Ta, sig), ss = smoothed(A, "cs", c.Ts, sig);
  return { tx: (interp(A, c.Tx, t) - interp(A, sx, t)) / A.sc, ty: (interp(A, c.Ty, t) - interp(A, sy, t)) / A.sc, th: interp(A, c.Ta, t) - interp(A, sa, t), s: Math.exp(interp(A, c.Ts, t) - interp(A, ss, t)) };
}

// ---------- encuadre ----------
// centro y tamaño en el original, giro y, si el encuadre se sale, cómo completar los bordes (fill)
export function viewAt(it, srcT, fmt, fps) {
  const r = cropRect(it, fmt); let sw = r.sw, sh = r.sh, cx = r.sx + sw / 2, cy = r.sy + sh / 2, angle = 0;
  if (it.kind === "vid" && it.motion) {
    const m = it.motion, cam = m.stab && analysisReady(it, fps) ? it.analysis : null, A = m.lock ? trackA(it) : null;
    if (A) { // clavado: el punto va exacto al centro; el zoom es fijo en todo el video y lo que falte en los bordes se completa
      const z = lockZoom(it, A, cam, sw, sh).z, p = trackAt(A, srcT, pathSmooth(m)), c = cam ? camAt(cam, srcT, m.stabSmooth) : { th: 0, s: 1 };
      return { cx: p.x, cy: p.y, sw: sw / z * c.s, sh: sh / z * c.s, angle: c.th, fill: m.lockFill, w: it.w, h: it.h };
    }
    if (cam) {
      const z = 1 + m.margin, c = camAt(cam, srcT, m.stabSmooth); cx += c.tx; cy += c.ty; angle = c.th; sw *= c.s / z; sh *= c.s / z;
      cx = sw < it.w ? clamp(cx, sw / 2, it.w - sw / 2) : it.w / 2; cy = sh < it.h ? clamp(cy, sh / 2, it.h - sh / 2) : it.h / 2;
    }
  }
  return { cx, cy, sw, sh, angle };
}
// zoom necesario para que, con el punto en el centro, el encuadre nunca se salga del original; se limita a lockMax
export function lockZoom(it, A, cam, sw, sh) {
  const m = it.motion, key = ["lz", sw.toFixed(1), sh.toFixed(1), it.trim[0].toFixed(3), it.trim[1].toFixed(3), pathSmooth(m), cam ? cam.key + m.stabSmooth : 0].join("|");
  if (A.lzKey !== key) { let need = 1; const T = it.track, [a, b] = gridRange(it, T.step, T.n, T.off);
    for (let k = a; k <= b; k++) { const t = T.off + k * T.step, p = trackAt(A, t, pathSmooth(m)), c = cam ? camAt(cam, t, m.stabSmooth) : { th: 0, s: 1 }, C = Math.abs(Math.cos(c.th)), S = Math.abs(Math.sin(c.th));
      const ax = Math.max(1, Math.min(p.x, it.w - p.x)), ay = Math.max(1, Math.min(p.y, it.h - p.y)); need = Math.max(need, (sw * C + sh * S) * c.s / 2 / ax, (sw * S + sh * C) * c.s / 2 / ay); }
    A.lzKey = key; A.lzNeed = need * 1.002; }
  return { need: A.lzNeed, z: Math.min(A.lzNeed, m.lockMax) };
}
export function lockInfo(it, fmt, fps) {
  const m = motionOf(it), A = trackA(it); if (!A || !m.lock) return null; const r = cropRect(it, fmt);
  return lockZoom(it, A, m.stab && analysisReady(it, fps) ? it.analysis : null, r.sw, r.sh);
}
// el mismo encuadre en 2D (editor y detección de objetos)
const fc = document.createElement("canvas"), fcx = fc.getContext("2d");
export function drawView(x, src, W, H, v, alpha) {
  let spill = null; const nw = src.srcW || src.videoWidth || src.width, nh = src.srcH || src.videoHeight || src.height;
  if (v.fill) { const C = Math.abs(Math.cos(v.angle)), S = Math.abs(Math.sin(v.angle)), hx = (v.sw * C + v.sh * S) / 2, hy = (v.sw * S + v.sh * C) / 2; spill = [v.cx - hx < 0, v.cx + hx > v.w, v.cy - hy < 0, v.cy + hy > v.h]; if (!spill.includes(true)) spill = null; }
  if (spill && alpha != null && alpha < 1) { if (fc.width !== W || fc.height !== H) { fc.width = W; fc.height = H; } drawView(fcx, src, W, H, v); x.save(); x.globalAlpha = alpha; x.drawImage(fc, 0, 0); x.restore(); return; }
  x.save(); x.globalCompositeOperation = "source-over"; x.globalAlpha = alpha == null ? 1 : alpha;
  if (alpha == null || alpha >= 1) { x.fillStyle = "#000"; x.fillRect(0, 0, W, H); }
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
  if (spill && v.fill === "blur") { const k = 1.1 * Math.max(W / v.w, H / v.h); x.filter = `blur(${Math.round(Math.min(W, H) * 0.03)}px)`; x.drawImage(src, (W - v.w * k) / 2, (H - v.h * k) / 2, v.w * k, v.h * k); x.filter = "none"; }
  const k = W / v.sw; x.setTransform(k, 0, 0, k, W / 2, H / 2); if (v.angle) x.rotate(-v.angle); x.translate(-v.cx, -v.cy);
  if (spill && v.fill === "mirror") for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    if ((!i && !j) || (i < 0 && !spill[0]) || (i > 0 && !spill[1]) || (j < 0 && !spill[2]) || (j > 0 && !spill[3])) continue;
    x.save(); x.translate(i > 0 ? 2 * v.w - 1 : i < 0 ? 1 : 0, j > 0 ? 2 * v.h - 1 : j < 0 ? 1 : 0); x.scale(i ? -1 : 1, j ? -1 : 1); x.drawImage(src, 0, 0, nw, nh); x.restore(); }
  x.drawImage(src, 0, 0, nw, nh); x.restore();
}
export function toOut(v, W, H, p) { const k = W / v.sw, c = Math.cos(-v.angle), s = Math.sin(-v.angle), dx = p.x - v.cx, dy = p.y - v.cy; return { x: W / 2 + k * (c * dx - s * dy), y: H / 2 + k * (s * dx + c * dy) }; }
export function toSrc(v, W, H, o) { const k = W / v.sw, c = Math.cos(v.angle), s = Math.sin(v.angle), dx = (o.x - W / 2) / k, dy = (o.y - H / 2) / k; return { x: v.cx + c * dx - s * dy, y: v.cy + s * dx + c * dy }; }
export function drawMarker(x, W, H, it, v, srcT, fps, colKey) {
  const m = it.motion; const A = m && m.marker ? trackA(it) : null; if (!A) return false;
  const p = trackAt(A, srcT, 0); if (!p) return false;
  const o = toOut(v, W, H, p), u = Math.min(W, H) / 1080, col = (HUDCOLS.find(c => c[0] === colKey) || HUDCOLS[0])[2];
  x.save(); x.strokeStyle = col; x.fillStyle = col; x.lineWidth = Math.max(1.5, 2.2 * u); x.lineCap = "round";
  if (m.trail > 0) { const n = 30; let last = null;
    for (let i = 0; i <= n; i++) { const t = srcT - m.trail * (1 - i / n); if (t < it.trim[0]) continue; const q = toOut(v, W, H, trackAt(A, t, 0.05));
      if (last) { x.globalAlpha = 0.15 + 0.85 * i / n; x.beginPath(); x.moveTo(last.x, last.y); x.lineTo(q.x, q.y); x.stroke(); } last = q; }
    x.globalAlpha = 1; }
  const R = 34 * u;
  if (m.mstyle === "reticle") { x.beginPath(); x.arc(o.x, o.y, R, 0, Math.PI * 2); x.stroke(); x.beginPath();
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { x.moveTo(o.x + a * R * 0.55, o.y + b * R * 0.55); x.lineTo(o.x + a * R * 1.45, o.y + b * R * 1.45); } x.stroke();
    x.beginPath(); x.arc(o.x, o.y, 2.5 * u, 0, Math.PI * 2); x.fill(); }
  else if (m.mstyle === "box") { const b = R * 1.5, l = b * 0.45; x.beginPath();
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const cx = o.x + sx * b, cy = o.y + sy * b; x.moveTo(cx, cy - sy * l); x.lineTo(cx, cy); x.lineTo(cx - sx * l, cy); } x.stroke(); }
  else { x.beginPath(); x.arc(o.x, o.y, 7 * u, 0, Math.PI * 2); x.fill(); x.beginPath(); x.arc(o.x, o.y, 16 * u, 0, Math.PI * 2); x.stroke(); }
  const fs = Math.round(20 * u); x.font = `500 ${fs}px "Martian Mono",ui-monospace,monospace`; x.textBaseline = "middle";
  const lab = (m.mtext || "PUNTO").toUpperCase() + "  " + (p.x / it.w).toFixed(3) + " " + (p.y / it.h).toFixed(3), lx = o.x + R * 1.7, ly = o.y - R * 0.9;
  x.textAlign = lx + x.measureText(lab).width > W - 10 ? "right" : "left"; x.fillText(lab, x.textAlign === "right" ? o.x - R * 1.7 : lx, ly);
  x.restore(); return true;
}

// ---------- seguimiento de punto: denso sobre el original, sin depender de la velocidad de salida ----------
// it.track: una muestra cada `step` segundos de TODO el video (no del tramo), así recortar o cambiar la velocidad no lo invalida.
// x,y en píxeles del original (NaN = sin punto), s = confianza 0–1, key = 1 si el punto lo puso la persona.
export const TR=16, gridT=(it,k,step,off=0)=>Math.min(off+k*step+SEEK,it.dur-0.01), gridK=(t,step,off=0)=>Math.round((t-SEEK-off)/step);
// La grilla cae siempre justo sobre los cuadros que se exportan (y los de la mezcla), para que el punto quede clavado sin interpolar.
// trate 0 = solo esos cuadros; si no, se agregan intermedios hasta llegar a esa cantidad por segundo.
export function trackGrid(it){ const m=motionOf(it), o=m.speed/env.fps, b=(m.speed>1?m.blend:0)+1, n=m.trate?b*Math.max(1,Math.ceil(o*m.trate/b-1e-6)):b, step=o/n, a=it.trim[0]; return {step,off:a-Math.floor(a/step+1e-6)*step}; }
export function newTrack(it,step,off){ const n=Math.max(2,Math.floor((it.dur-0.02-off)/step)+1); return {step,off,n,x:new Float32Array(n).fill(NaN),y:new Float32Array(n).fill(NaN),s:new Float32Array(n),key:new Uint8Array(n),last:-1,rev:0}; }
let trackRev=0;
export const bumpRev=()=>(trackRev+=1e6);
export function trackOf(it){
  const {step,off}=trackGrid(it), same=T=>T&&Math.abs(T.step-step)<1e-7&&Math.abs(T.off-off)<1e-5; let T=it.track; if(same(T)) return T;
  // cambió la velocidad, el recorte o la precisión: se remuestrea desde el último recorrido que se editó, así ir y volver no lo degrada
  if(T&&T.from&&T.rev===T.rev0) T=T.from; if(same(T)) return it.track=T;
  const N=newTrack(it,step,off);
  if(T){
    for(let k=0;k<N.n;k++){ const f=(off+k*step-T.off)/T.step; if(f<-0.01||f>T.n-0.99) continue; const a=Math.max(0,Math.floor(f+1e-3)), b=Math.min(T.n-1,a+1), u=clamp(f-a,0,1);
      if(u<0.01||isNaN(T.x[b])){ if(u<0.5){ N.x[k]=T.x[a]; N.y[k]=T.y[a]; N.s[k]=T.s[a]; } }
      else if(!isNaN(T.x[a])){ N.x[k]=T.x[a]+(T.x[b]-T.x[a])*u; N.y[k]=T.y[a]+(T.y[b]-T.y[a])*u; N.s[k]=Math.min(T.s[a],T.s[b]); } }
    const mp=k=>clamp(Math.round((T.off+k*T.step-off)/step),0,N.n-1);
    for(let k=0;k<T.n;k++) if(T.key[k]){ const j=mp(k); N.key[j]=1; N.s[j]=1; if(isNaN(N.x[j])){ N.x[j]=T.x[k]; N.y[j]=T.y[k]; } }
    N.last=T.last<0?-1:mp(T.last); N.from=T; }
  N.rev=N.rev0=(trackRev+=1e6);
  return it.track=N;
}
export const hasTrack=it=>!!trackA(it);
// recorrido listo para usar: los huecos se interpolan y las puntas quedan quietas. Misma forma que espera trackAt.
export function trackA(it){
  if(!it.track) return null; const T=trackOf(it), gap=gapMode(motionOf(it)); if(T.A&&T.A.rev===T.rev&&T.A.gap===gap) return T.A.track?T.A:null;
  const n=T.n, x=Float32Array.from(T.x), y=Float32Array.from(T.y), times=new Float64Array(n); let last=-1;
  // velocidad (por muestra) con la que el punto entra o sale de un hueco, promediada en ~0,3 s
  const R3=Math.max(1,Math.round(0.3/T.step)), vel=(k,d)=>{ let j=k; while(Math.abs(j-k)<R3&&j+d>=0&&j+d<n&&!isNaN(T.x[j+d])) j+=d; return j===k?null:[(T.x[k]-T.x[j])/(k-j),(T.y[k]-T.y[j])/(k-j)]; };
  for(let k=0;k<n;k++){ times[k]=T.off+k*T.step; if(isNaN(T.x[k])) continue;
    if(last>=0&&k-last>1){ const g=k-last, dx=T.x[k]-T.x[last], dy=T.y[k]-T.y[last]; let a=null, b=null;
      if(gap==="smooth"){ const lim=v=>{ if(!v) return [dx,dy]; const q=[v[0]*g,v[1]*g], h=Math.hypot(...q), mx=2*Math.hypot(dx,dy)+0.05*Math.min(it.w,it.h); return h>mx?[q[0]*mx/h,q[1]*mx/h]:q; }; a=lim(vel(last,-1)); b=lim(vel(k,1)); }
      else a=b=[dx,dy]; // Hermite con esas velocidades = línea recta
      if(gap==="hold") for(let j=last+1;j<k;j++){ x[j]=T.x[last]; y[j]=T.y[last]; }
      else for(let j=last+1;j<k;j++){ const u=(j-last)/g, h1=u*u*(3-2*u), h2=u*(1-u)*(1-u), h3=u*u*(u-1);
        x[j]=T.x[last]+dx*h1+a[0]*h2+b[0]*h3; y[j]=T.y[last]+dy*h1+a[1]*h2+b[1]*h3; } }
    else if(last<0) for(let j=0;j<k;j++){ x[j]=T.x[k]; y[j]=T.y[k]; }
    last=k; }
  for(let j=last+1;last>=0&&j<n;j++){ x[j]=T.x[last]; y[j]=T.y[last]; }
  T.A={rev:T.rev,gap,first:T.x.findIndex(v=>!isNaN(v)),last,times,step:T.step,sc:1,track:last>=0?{x,y}:null,cache:{}};
  return last>=0?T.A:null;
}
export function gridRange(it,step,n,off=0){ const a=Math.max(0,Math.ceil((it.trim[0]-off)/step-1e-3)), b=Math.min(n-1,Math.floor((it.trim[1]-1e-3-off)/step)); return [a,Math.max(a,b)]; }
export function trackCover(it){ if(!it.track) return 0; const T=trackOf(it), [a,b]=gridRange(it,T.step,T.n,T.off); let c=0; for(let k=a;k<=b;k++) if(!isNaN(T.x[k])) c++; return c/(b-a+1); }

// ventana cuadrada de (2r+1)² píxeles a color centrada en (cx,cy) del original, a escala sc
const wc=document.createElement("canvas"), wcx=wc.getContext("2d",{willReadFrequently:true});
function grabWin(src,it,cx,cy,sc,r){
  const N=2*r+1; if(wc.width<N||wc.height<N){ wc.width=wc.height=N+32; }
  wcx.setTransform(1,0,0,1,0,0); wcx.fillStyle="#000"; wcx.fillRect(0,0,N,N);
  wcx.setTransform(sc,0,0,sc,N/2-cx*sc,N/2-cy*sc); wcx.imageSmoothingEnabled=true; wcx.imageSmoothingQuality="medium"; wcx.drawImage(src,0,0,it.w,it.h);
  const d=wcx.getImageData(0,0,N,N).data, o=new Float32Array(3*N*N);
  for(let i=0,j=0;j<d.length;i+=3,j+=4){ o[i]=d[j]/255; o[i+1]=d[j+1]/255; o[i+2]=d[j+2]/255; }
  return {d:o,N,r};
}
// plantilla: cada canal con media 0 y todo con norma 1
function normTpl(W){
  const p=Float32Array.from(W.d), n=W.N*W.N; let ss=0;
  for(let c=0;c<3;c++){ let m=0; for(let i=c;i<p.length;i+=3) m+=p[i]; m/=n; for(let i=c;i<p.length;i+=3){ p[i]-=m; ss+=p[i]*p[i]; } }
  const q=Math.sqrt(ss)||1e-6; for(let i=0;i<p.length;i++) p[i]/=q;
  return {p,r:W.r,sd:Math.sqrt(ss/p.length)};
}
function nccC(T,W,dx,dy){
  const r=T.r, p=T.p, d=W.d, N=W.N, cx=W.r+dx, cy=W.r+dy; if(cx<r||cy<r||cx>=N-r||cy>=N-r) return -2;
  let a=0,b=0,c=0,ss=0,sp=0,k=0; const w=3*(2*r+1);
  for(let y=-r;y<=r;y++){ let o=3*((cy+y)*N+cx-r); for(const e=o+w;o<e;o+=3,k+=3){ const R=d[o],Gc=d[o+1],B=d[o+2]; a+=R; b+=Gc; c+=B; ss+=R*R+Gc*Gc+B*B; sp+=R*p[k]+Gc*p[k+1]+B*p[k+2]; } }
  const v=ss-(a*a+b*b+c*c)/((2*r+1)*(2*r+1)); return v<1e-4?-2:sp/Math.sqrt(v);
}
function tplAt(src,it,x,y,sc){ return {f:normTpl(grabWin(src,it,x,y,sc,TR)),c:normTpl(grabWin(src,it,x,y,sc/2,TR>>1))}; }
function peak(T,W,x0,y0,rad){
  let best=-2,bx=x0,by=y0; for(let y=y0-rad;y<=y0+rad;y++) for(let x=x0-rad;x<=x0+rad;x++){ const s=nccC(T,W,x,y); if(s>best){ best=s; bx=x; by=y; } }
  const l=nccC(T,W,bx-1,by), r=nccC(T,W,bx+1,by), u=nccC(T,W,bx,by-1), d=nccC(T,W,bx,by+1), dX=l-2*best+r, dY=u-2*best+d;
  return {s:best, x:bx+(l>-2&&r>-2&&dX<0?clamp(0.5*(l-r)/dX,-0.5,0.5):0), y:by+(u>-2&&d>-2&&dY<0?clamp(0.5*(u-d)/dY,-0.5,0.5):0)};
}
// busca dentro del área: primero grueso en toda la ventana, después fino. A = plantilla que se adapta, K = ancla (el punto puesto a mano), que evita la deriva
function seekPoint(src,it,S,px,py,sc0,ratio,scales){
  const rc=TR>>1, R=Math.ceil((rc+0.5)*ratio), lim=R-rc; let best=-2,bx=0,by=0,sc=sc0;
  for(const q of scales){ const W=grabWin(src,it,px,py,sc0*q/2,R); // con saltos grandes el objeto también cambia de tamaño
    for(let y=-lim;y<=lim;y++) for(let x=-lim;x<=lim;x++){ const s=nccC(S.A.c,W,x,y)-0.08*(x*x+y*y)/(lim*lim+1); if(s>best){ best=s; bx=x; by=y; sc=sc0*q; } } }
  const cx=px+bx*2/sc, cy=py+by*2/sc, F=grabWin(src,it,cx,cy,sc,TR+6), a=peak(S.A.f,F,0,0,4);
  const k=peak(S.K.f,F,clamp(Math.round(a.x),-4,4),clamp(Math.round(a.y),-4,4),2), q=k.s>0.8?k:a;
  return {x:cx+q.x/sc,y:cy+q.y/sc,score:Math.max(a.s,k.s),anchor:k.s};
}
// entre muestras separadas el punto puede saltar más: el área crece sola (y así se dibuja)
export const searchGain=it=>{ const s=trackOf(it).step; return s>0.1?1+Math.min(1.5,s*2.5):1; }, effSearch=it=>Math.min(12,motionOf(it).tsearch*searchGain(it));
// sigue el punto desde k hacia dir (+1/-1) hasta otro punto puesto a mano, el final del tramo, que se pierda o que lo paren
export async function trackRun(it,k0,dir,onFrame,stopped){
  const T=trackOf(it), m=motionOf(it), [ka,kb]=gridRange(it,T.step,T.n,T.off), far=T.step>0.15, ratio=effSearch(it), scales=far?[1,0.92,1.09]:[1], box=m.tbox*Math.min(it.w,it.h), sc=(2*TR+1)/box;
  let end=dir>0?kb:ka; for(let k=k0+dir;dir>0?k<=kb:k>=ka;k+=dir) if(T.key[k]){ end=k-dir; break; }
  // nada se borra por adelantado: cada muestra se reemplaza recién cuando se la encuentra
  const go=m.tlost==="go"; let gaps=0;
  // los cuadros se leen en orden, al tamaño que necesita la búsqueda (el doble de la escala más fina)
  const ks=[k0]; for(let k=k0+dir;dir>0?k<=end:k>=end;k+=dir) ks.push(k);
  const fr=openFrames(it,ks.map(k=>gridT(it,k,T.step,T.off)),{long:Math.max(960,Math.max(it.w,it.h)*Math.min(1,sc*2.2)),video:env.video}); let src;
  try{
  src=env.frame=await fr.at(0);
  let pos=[T.x[k0],T.y[k0]], vel=[0,0], lost=0, firstLost=k0; const t0=tplAt(src,it,pos[0],pos[1],sc), S={A:t0,K:t0}; S.A={f:{...t0.f,p:t0.f.p.slice()},c:{...t0.c,p:t0.c.p.slice()}};
  const flat=t0.f.sd<0.03;
  for(let k=k0+dir;dir>0?k<=end:k>=end;k+=dir){
    if(stopped()) return {why:"stop",k:k-dir,flat};
    src=env.frame=await fr.at(Math.abs(k-k0));
    const pr=[pos[0]+vel[0],pos[1]+vel[1]], f=seekPoint(src,it,S,pr[0],pr[1],sc,Math.min(Math.max(10,ratio),ratio*(1+0.15*lost)),scales);
    const need=lost>3?Math.max(m.tmin+0.1,0.72):m.tmin; // para reengancharse después de perderlo hay que estar más seguro
    if(f.score>=need&&f.x>=0&&f.y>=0&&f.x<=it.w&&f.y<=it.h){
      if(lost){ gaps++; for(let j=firstLost;j!==k;j+=dir){ T.x[j]=T.y[j]=NaN; T.s[j]=0; } } // perdido y reencontrado: el hueco se interpola
      vel=lost||far?[0,0]:[(f.x-pos[0])*0.6+vel[0]*0.4,(f.y-pos[1])*0.6+vel[1]*0.4]; pos=[f.x,f.y]; lost=0;
      T.x[k]=f.x; T.y[k]=f.y; T.s[k]=f.score;
      const N=tplAt(src,it,f.x,f.y,sc);
      if(f.score>Math.max(0.7,m.tmin)) for(const l of ["f","c"]){ const a=S.A[l].p, b=N[l].p; let q=0; for(let i=0;i<a.length;i++){ a[i]=a[i]*0.8+b[i]*0.2; q+=a[i]*a[i]; } q=Math.sqrt(q)||1; for(let i=0;i<a.length;i++) a[i]/=q; }
      if(f.anchor<0.65&&f.score>0.85) S.K=N; // el objeto ya cambió mucho (se acercó, giró): ancla nueva
    } else { if(!lost) firstLost=k; lost++; vel=[vel[0]*0.6,vel[1]*0.6]; pos=[clamp(pr[0],0,it.w),clamp(pr[1],0,it.h)];
      if(!go&&(lost*T.step>0.6||lost>=12)){ T.rev++; return {why:"lost",k:firstLost,flat}; } }
    T.rev++; onFrame(k,f,pr,lost);
    await new Promise(r=>setTimeout(r,0));
  }
  const atEnd=end===(dir>0?kb:ka); if(lost&&!atEnd){ gaps++; for(let j=firstLost;j!==end+dir;j+=dir){ T.x[j]=T.y[j]=NaN; T.s[j]=0; } T.rev++; return {why:"key",k:end,flat,gaps}; }
  if(lost) return {why:go?"tail":"lost",k:firstLost,flat,gaps};
  return {why:atEnd?"end":"key",k:end,flat,gaps};
  } finally { env.frame=null; fr.close(); }
}

