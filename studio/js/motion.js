// Encuadre y movimiento: formato y recorte, seguimiento de un punto (correlación de parches en dos escalas, subpíxel),
// movimiento de cámara entre cuadros (similitud con descarte de atípicos), estabilización, centrado y marcador.
import { clamp, median, even } from "./util.js";
import { readFrames } from "./media.js";
import { HUDCOLS } from "./catalog.js";

export const MDEF = { pt: null, lock: false, lockSmooth: 0.4, marker: true, mstyle: "reticle", trail: 1.2, mtext: "", stab: false, stabSmooth: 0.5, margin: 0.12, speed: 1, blend: 0 };
export const motionOf = it => (it.motion ||= JSON.parse(JSON.stringify(MDEF)));
const needsTrack = m => !!m.pt && (m.lock || m.marker), needsCam = m => !!m.stab;
export const analysisStep = (m, fps) => m.speed > 1 ? m.speed / fps : (needsCam(m) ? 1 / fps : 1 / 15);
export function analysisKey(it, fps) { const m = motionOf(it); return JSON.stringify([it.trim[0].toFixed(3), it.trim[1].toFixed(3), analysisStep(m, fps).toFixed(4), needsTrack(m) ? m.pt : null, needsCam(m)]); }
export const analysisReady = (it, fps) => !!(it.analysis && it.analysis.key === analysisKey(it, fps));
export const analysisNeeded = (it, fps) => { const m = motionOf(it); return (needsTrack(m) || needsCam(m)) && !analysisReady(it, fps); };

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
  if (fmt === "orig") { const k = Math.min(1, (size === 1080 ? 1920 : 3840) / Math.max(rect.sw, rect.sh)); W = rect.sw * k; H = rect.sh * k; }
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
// recorre el tramo una vez, en orden, y guarda el recorrido del punto y el movimiento de la cámara
export async function analyze(it, fps, video, onp, cancelled) {
  const m = motionOf(it), doTrack = needsTrack(m), doCam = needsCam(m);
  if (!doTrack && !doCam) { it.analysis = null; return; }
  const key = analysisKey(it, fps); if (it.analysis && it.analysis.key === key) return;
  const step = analysisStep(m, fps), a0 = it.trim[0], a1 = it.trim[1], times = [];
  for (let t = a0; t < a1 - 1e-4; t += step) times.push(t);
  const N = times.length, short = N > 400 ? 240 : 360, sc = Math.min(1, short / Math.min(it.w, it.h)), aw = even(it.w * sc), ah = even(it.h * sc);
  const px = new Float32Array(N).fill(NaN), py = new Float32Array(N).fill(NaN);
  const pdx = new Float32Array(N), pdy = new Float32Array(N), pda = new Float32Array(N), pds = new Float32Array(N);
  const R = Math.round(clamp(14 + step * 180, 16, 64)), tr = Math.max(8, Math.round(Math.min(aw, ah) * 0.03));
  let k0 = 0; if (doTrack) { let bd = 1e9; times.forEach((t, k) => { const d = Math.abs(t - m.pt.t); if (d < bd) { bd = d; k0 = k; } }); }
  const stored = [], cv = document.createElement("canvas"), total = N + (doTrack ? k0 : 0);
  let prev = null, pred = [0, 0], T = null, pos = null, vel = [0, 0], k = 0;
  const track = (F, kk) => { // un paso de seguimiento sobre el cuadro F
    const pr = [pos[0] + vel[0], pos[1] + vel[1]], f = findPatch(T, F, pr[0], pr[1], R);
    if (f.score > 0.5) {
      vel = [(f.x - pos[0]) * 0.7 + vel[0] * 0.3, (f.y - pos[1]) * 0.7 + vel[1] * 0.3]; pos = [f.x, f.y]; px[kk] = f.x; py[kk] = f.y;
      if (f.score > 0.75) { const N2 = makeTemplate(F, f.x, f.y, tr); if (N2) for (const lv of ["p0", "p1"]) { const a = T[lv].p, b = N2[lv].p; for (let q = 0; q < a.length; q++) a[q] = a[q] * 0.85 + b[q] * 0.15; } }
    } else { vel = [vel[0] * 0.6, vel[1] * 0.6]; pos = pr; }
  };
  const initTrack = F => { pos = [m.pt.x * sc, m.pt.y * sc]; vel = [0, 0]; T = makeTemplate(F, pos[0], pos[1], tr); px[k0] = pos[0]; py[k0] = pos[1]; };
  for await (const fr of readFrames(it, times, aw, ah, video)) {
    if (cancelled && cancelled()) throw new Error("cancelado");
    if (k >= N) break;
    const F = grayOf(fr.img, it.w, it.h, aw, ah, cv);
    if (doCam && prev) { const mo = frameMotion(prev, F, pred, R); pred = [mo.dx, mo.dy]; pdx[k - 1] = mo.dx; pdy[k - 1] = mo.dy; pda[k - 1] = mo.da; pds[k - 1] = mo.ds; }
    if (doTrack) { if (k === k0) initTrack(F); else if (k > k0 && T) track(F, k); if (k <= k0) stored[k] = F; }
    prev = F; k++; onp && onp(k / total, k, total);
  }
  if (doTrack && k0 > 0 && stored[k0]) { // hacia atrás desde el cuadro elegido
    initTrack(stored[k0]);
    for (let kk = k0 - 1; kk >= 0; kk--) { if (cancelled && cancelled()) throw new Error("cancelado"); if (stored[kk] && T) track(stored[kk], kk); stored[kk + 1] = null; onp && onp((N + k0 - kk) / total, N + k0 - kk, total); }
  }
  let cov = 0;
  if (doTrack) { const ok = []; for (let i = 0; i < N; i++) if (!isNaN(px[i])) ok.push(i); cov = ok.length / N;
    for (let i = 0; i < N; i++) if (isNaN(px[i]) && ok.length) { let a = -1, b = -1; for (const o of ok) { if (o < i) a = o; else { b = o; break; } }
      if (a < 0) { px[i] = px[b]; py[i] = py[b]; } else if (b < 0) { px[i] = px[a]; py[i] = py[a]; } else { const f = (i - a) / (b - a); px[i] = px[a] + (px[b] - px[a]) * f; py[i] = py[a] + (py[b] - py[a]) * f; } } }
  const Tx = new Float32Array(N), Ty = new Float32Array(N), Ta = new Float32Array(N), Ts = new Float32Array(N);
  for (let i = 1; i < N; i++) { Tx[i] = Tx[i - 1] + pdx[i - 1]; Ty[i] = Ty[i - 1] + pdy[i - 1]; Ta[i] = Ta[i - 1] + pda[i - 1]; Ts[i] = Ts[i - 1] + pds[i - 1]; }
  it.analysis = { key, times, step, sc, track: doTrack ? { x: px, y: py, cov } : null, cam: doCam ? { Tx, Ty, Ta, Ts } : null, cache: {} };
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
export function trackAt(A, t, smooth) {
  if (!A || !A.track) return null; const sig = smooth > 0 ? (0.05 + smooth * 1.2) / A.step : 0;
  return { x: interp(A, smoothed(A, "tx", A.track.x, sig), t) / A.sc, y: interp(A, smoothed(A, "ty", A.track.y, sig), t) / A.sc };
}
function camAt(A, t, smooth) {
  const c = A.cam, sig = 2 + smooth * 28;
  const sx = smoothed(A, "cx", c.Tx, sig), sy = smoothed(A, "cy", c.Ty, sig), sa = smoothed(A, "ca", c.Ta, sig), ss = smoothed(A, "cs", c.Ts, sig);
  return { tx: (interp(A, c.Tx, t) - interp(A, sx, t)) / A.sc, ty: (interp(A, c.Ty, t) - interp(A, sy, t)) / A.sc, th: interp(A, c.Ta, t) - interp(A, sa, t), s: Math.exp(interp(A, c.Ts, t) - interp(A, ss, t)) };
}
// encuadre de un cuadro: centro y tamaño en el original, y giro
export function viewAt(it, srcT, fmt, fps) {
  const r = cropRect(it, fmt); let sw = r.sw, sh = r.sh, cx = r.sx + sw / 2, cy = r.sy + sh / 2, angle = 0;
  if (it.kind === "vid" && it.motion && analysisReady(it, fps)) {
    const m = it.motion, A = it.analysis;
    if (m.stab || m.lock) { const z = 1 + m.margin; sw /= z; sh /= z; }
    if (m.stab && A.cam) { const c = camAt(A, srcT, m.stabSmooth); cx += c.tx; cy += c.ty; angle = c.th; sw *= c.s; sh *= c.s; }
    if (m.lock && A.track) { const p = trackAt(A, srcT, m.lockSmooth); if (p) { cx = p.x; cy = p.y; } }
    cx = sw < it.w ? clamp(cx, sw / 2, it.w - sw / 2) : it.w / 2; cy = sh < it.h ? clamp(cy, sh / 2, it.h - sh / 2) : it.h / 2;
  }
  return { cx, cy, sw, sh, angle };
}
export function toOut(v, W, H, p) { const k = W / v.sw, c = Math.cos(-v.angle), s = Math.sin(-v.angle), dx = p.x - v.cx, dy = p.y - v.cy; return { x: W / 2 + k * (c * dx - s * dy), y: H / 2 + k * (s * dx + c * dy) }; }
export function toSrc(v, W, H, o) { const k = W / v.sw, c = Math.cos(v.angle), s = Math.sin(v.angle), dx = (o.x - W / 2) / k, dy = (o.y - H / 2) / k; return { x: v.cx + c * dx - s * dy, y: v.cy + s * dx + c * dy }; }
// cuánto del video el punto queda fuera del área que el encuadre puede alcanzar
export function lockReach(it, fmt, fps) {
  const m = motionOf(it); if (!m.lock || !analysisReady(it, fps) || !it.analysis.track) return 0;
  let out = 0; const A = it.analysis, n = 40;
  for (let i = 0; i < n; i++) { const t = A.times[0] + (A.times[A.times.length - 1] - A.times[0]) * i / (n - 1), p = trackAt(A, t, m.lockSmooth), v = viewAt(it, t, fmt, fps); if (Math.hypot(p.x - v.cx, p.y - v.cy) > v.sw * 0.04) out++; }
  return out / n;
}
export function drawMarker(x, W, H, it, v, srcT, fps, colKey) {
  const m = it.motion; if (!m || !m.marker || !analysisReady(it, fps) || !it.analysis.track) return false;
  const A = it.analysis, p = trackAt(A, srcT, 0); if (!p) return false;
  const o = toOut(v, W, H, p), u = Math.min(W, H) / 1080, col = (HUDCOLS.find(c => c[0] === colKey) || HUDCOLS[0])[2];
  x.save(); x.strokeStyle = col; x.fillStyle = col; x.lineWidth = Math.max(1.5, 2.2 * u); x.lineCap = "round";
  if (m.trail > 0) { const n = 30; let last = null;
    for (let i = 0; i <= n; i++) { const t = srcT - m.trail * (1 - i / n); if (t < A.times[0]) continue; const q = toOut(v, W, H, trackAt(A, t, 0.05));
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
