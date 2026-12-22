// Objetos para clones: detectar, elegir a mano y seguir antes de procesar.
// it.objs.fr: detecciones por muestra (cajas en el original). it.objs.subs: lo elegido a mano; cada uno se enlaza cuadro a
// cuadro desde donde se tocó, con cortes from/to. El enlace es solo cálculo: corregir no vuelve a correr el modelo.
import { clamp } from "./util.js";
import * as ML from "./ml.js";
import { openFrames } from "./frames.js";
import { env, SEEK, motionOf, viewAt, toSrc, drawView, cropRect, gridT, gridK, gridRange, hasTrack, pathSmooth, gapMode } from "./motion.js";

// params(): { target, conf, res } de la capa Clones; editing(): si el editor de objetos está abierto
export const oenv = { params: () => ({ target: "person", conf: 0.35, res: 480 }), editing: () => false };
export const SUBCOL = ["#ffb547", "#4fd1c5", "#ff6fae", "#9ad94f", "#8fa8ff", "#ff7a4d", "#e6e04a", "#c78bff"];
export const subCol = s => SUBCOL[s.id % SUBCOL.length];

export function objsOf(it) {
  const m = motionOf(it), c = oenv.params(), step = clamp(m.speed / env.fps, 0.1, 0.2), lock = m.lock && hasTrack(it);
  const key = JSON.stringify([env.fmt, it.crop, c.conf, c.res, step, lock ? [m.lockMax, m.lockFill, pathSmooth(m), gapMode(m), it.trim, it.track.rev] : 0]);
  const o = it.objs || (it.objs = { subs: [], nid: 0, fr: new Map(), rev: 0 });
  if (o.key !== key) { o.key = key; o.step = step; o.fr = new Map(); o.rev++; }
  o.n = Math.max(2, Math.floor((it.dur - 0.02) / step) + 1); return o;
}
const boxIoU = ML.boxIoU;
function srcBox(v, W, H, d) { const p = [[d.x1, d.y1], [d.x2, d.y1], [d.x1, d.y2], [d.x2, d.y2]].map(([x, y]) => toSrc(v, W, H, { x, y })), X = p.map(q => q.x), Y = p.map(q => q.y); return [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)]; }
// cajas en el original; se descarta lo detectado en el relleno de los bordes (reflejos)
export function realDets(it, R, v, W, H) { R.dets = R.dets.filter(d => { const b = d.b = srcBox(v, W, H, d), x = (b[0] + b[2]) / 2, y = (b[1] + b[3]) / 2; return x >= 0 && y >= 0 && x <= it.w && y <= it.h; }); }

// detecta en un cuadro W×H ya armado como letterbox S×S (lb: {data, dx, dy}); las cajas quedan en píxeles del cuadro
export async function segFrame(lb, W, H, S, conf, raw = null) {
  const r = Math.min(S / W, S / H), nw = Math.round(W * r), nh = Math.round(H * r);
  const R = await ML.segDetect(lb.data, S, { conf, raw });
  for (const d of R.dets) { d.x1 = clamp((d.l[0] - lb.dx) / r, 0, W); d.y1 = clamp((d.l[1] - lb.dy) / r, 0, H); d.x2 = clamp((d.l[2] - lb.dx) / r, 0, W); d.y2 = clamp((d.l[3] - lb.dy) / r, 0, H); }
  Object.assign(R, { r, dx: lb.dx, dy: lb.dy, nw, nh, px: lb.data, W, H }); return R;
}
const lbc = document.createElement("canvas"), lbx = lbc.getContext("2d", { willReadFrequently: true });
export function letterboxCanvas(src, W, H, S) {
  if (lbc.width !== S) { lbc.width = lbc.height = S; }
  const r = Math.min(S / W, S / H), nw = Math.round(W * r), nh = Math.round(H * r), dx = (S - nw) >> 1, dy = (S - nh) >> 1;
  lbx.fillStyle = "rgb(114,114,114)"; lbx.fillRect(0, 0, S, S); lbx.drawImage(src, 0, 0, W, H, dx, dy, nw, nh);
  return { data: lbx.getImageData(0, 0, S, S).data, dx, dy };
}

function linkSub(o, sub) {
  const m = new Map(), kp = gridK(sub.t, o.step);
  for (const dir of [1, -1]) {
    let b = sub.b, sig = sub.sig.slice(), v = [0, 0], lost = 0;
    for (let k = kp; ; k += dir) {
      const t = k * o.step + SEEK, ds = o.fr.get(k); if (!ds || t < sub.from || t > sub.to) break;
      const w = b[2] - b[0], h = b[3] - b[1], pb = [b[0] + v[0], b[1] + v[1], b[2] + v[0], b[3] + v[1]], px = (pb[0] + pb[2]) / 2, py = (pb[1] + pb[3]) / 2, gate = Math.hypot(w, h) * (0.6 + 0.3 * lost);
      let best = null, bs = 0.4 + Math.min(0.15, lost * 0.03);
      for (const d of ds) { const q = d.b, prox = 1 - Math.hypot((q[0] + q[2]) / 2 - px, (q[1] + q[3]) / 2 - py) / gate; if (prox < 0) continue;
        let sim = 0; for (let i = 0; i < 64; i++) sim += Math.min(sig[i], d.sig[i]);
        const s = 0.4 * boxIoU(pb, q) + 0.25 * prox + 0.45 * sim - (d.cls !== sub.cls ? 0.15 : 0) - 0.12 * Math.abs(Math.log((q[2] - q[0]) * (q[3] - q[1]) / (w * h + 1e-6)));
        if (s > bs) { bs = s; best = d; } }
      if (best) { const q = best.b; if (k !== kp && !lost) v = [((q[0] + q[2] - b[0] - b[2]) / 2) * 0.6 + v[0] * 0.4, ((q[1] + q[3] - b[1] - b[3]) / 2) * 0.6 + v[1] * 0.4]; else v = [0, 0];
        b = q; lost = 0; for (let i = 0; i < 64; i++) sig[i] = sig[i] * 0.92 + best.sig[i] * 0.08; m.set(k, q); }
      else { b = pb; v = [v[0] * 0.7, v[1] * 0.7]; if (++lost * o.step > 2.5) break; }
    }
  }
  return m;
}
export function linksOf(o) { if (o.lrev !== o.rev) { o.lrev = o.rev; o.links = new Map(o.subs.map(s => [s.id, linkSub(o, s)])); } return o.links; }
// dónde se espera cada elegido en el tiempo t del original
function subBox(o, s, t) {
  if (t < s.from - 0.01 || t > s.to + 0.01) return null;
  const m = linksOf(o).get(s.id), f = (t - SEEK) / o.step, k = Math.floor(f + 1e-3), a = m.get(k), b = m.get(k + 1), u = clamp(f - k, 0, 1);
  if (a && b) return a.map((x, i) => x + (b[i] - x) * u); if (a || b) return a || b;
  return Math.abs(t - s.t) < o.step * 0.6 ? s.b : null;
}
export const pickMode = it => oenv.params().target === "pick" && !!(it.objs && it.objs.subs.length);
// la misma selección para el editor y para exportar: devuelve las detecciones que se clonan (d.sub = a qué elegido corresponde)
export function chooseDets(it, dets, t) {
  const g = oenv.params().target; for (const d of dets) d.sub = null;
  if (g === "pick") { if (!it.objs || (!it.objs.subs.length && !oenv.editing())) return [];
    const o = objsOf(it), out = [];
    for (const s of o.subs) { const e = subBox(o, s, t); if (!e) continue; let best = null, bi = 0.25; for (const d of dets) { const i = boxIoU(e, d.b); if (i > bi) { bi = i; best = d; } }
      if (best && !best.sub) { best.sub = s; out.push(best); } }
    return out; }
  if (g === "all") return dets.slice();
  if (g === "largest") return dets.length ? [dets.reduce((a, b) => (b.x2 - b.x1) * (b.y2 - b.y1) > (a.x2 - a.x1) * (a.y2 - a.y1) ? b : a)] : [];
  return dets.filter(d => d.cls === 0);
}
// detecta sobre el cuadro actual del video con el encuadre de salida
const dc = document.createElement("canvas"), dcx = dc.getContext("2d");
export async function detectHere(it, t, src = env.video) {
  const v = viewAt(it, t, env.fmt, env.fps), k = 640 / Math.max(v.sw, v.sh), W = Math.round(v.sw * k), H = Math.round(v.sh * k); if (dc.width !== W || dc.height !== H) { dc.width = W; dc.height = H; }
  drawView(dcx, src, W, H, v);
  const c = oenv.params(), S = +c.res || 480, R = await segFrame(letterboxCanvas(dc, W, H, S), W, H, S, c.conf);
  realDets(it, R, v, W, H); for (const d of R.dets) { d.mask = ML.detMask(R, d); d.sig = ML.maskSig(R, d, R.px); }
  return R;
}
export const slim = R => R.dets.map(d => ({ x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2, cls: d.cls, score: d.score, b: d.b, sig: d.sig }));
export function scanLeft(it) { const o = objsOf(it), [a, b] = gridRange(it, o.step, o.n); let c = 0; for (let k = a; k <= b; k++) if (!o.fr.has(k)) c++; return c; }
export async function scanObjs(it, onFrame, stopped) {
  const o = objsOf(it), [a, b] = gridRange(it, o.step, o.n), todo = []; for (let k = a; k <= b; k++) if (!o.fr.has(k)) todo.push(k);
  const c = cropRect(it, env.fmt), fr = openFrames(it, todo.map(k => gridT(it, k, o.step)), { long: Math.max(it.w, it.h) * Math.min(1, 960 / Math.max(c.sw, c.sh)), video: env.video });
  try { for (let i = 0; i < todo.length; i++) { if (stopped()) return false;
    const k = todo[i], t = gridT(it, k, o.step), src = env.frame = await fr.at(i), R = await detectHere(it, t, src); o.fr.set(k, slim(R)); o.rev++; onFrame(k, (i + 1) / todo.length, i + 1, todo.length); }
  return true; } finally { env.frame = null; fr.close(); }
}

// recorta los elegidos del cuadro (src: lienzo W×H) y los devuelve como un ImageBitmap con su posición
const mSmall = document.createElement("canvas"), msx = mSmall.getContext("2d"), mBig = document.createElement("canvas"), mbx = mBig.getContext("2d");
export async function cutout(src, W, H, R, keep) {
  if (!keep.length) return null;
  const { MW, MH, S, dx, dy, nw, nh } = R; if (mSmall.width !== MW || mSmall.height !== MH) { mSmall.width = MW; mSmall.height = MH; }
  const img = msx.createImageData(MW, MH), a = img.data; let bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9;
  for (const d of keep) { const m = d.mask || ML.detMask(R, d);
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) { const i = 4 * ((m.y0 + y) * MW + m.x0 + x), v = m.a[y * m.w + x]; if (v > a[i + 3]) { a[i] = a[i + 1] = a[i + 2] = 255; a[i + 3] = v; } }
    bx0 = Math.min(bx0, d.x1); by0 = Math.min(by0, d.y1); bx1 = Math.max(bx1, d.x2); by1 = Math.max(by1, d.y2); }
  msx.putImageData(img, 0, 0);
  const pad = Math.round(0.02 * Math.min(W, H)), X = clamp(Math.floor(bx0) - pad, 0, W - 1), Y = clamp(Math.floor(by0) - pad, 0, H - 1), X1 = clamp(Math.ceil(bx1) + pad, X + 1, W), Y1 = clamp(Math.ceil(by1) + pad, Y + 1, H);
  const cw = X1 - X, ch = Y1 - Y; mBig.width = cw; mBig.height = ch;
  mbx.drawImage(src, X, Y, cw, ch, 0, 0, cw, ch);
  mbx.globalCompositeOperation = "destination-in"; mbx.imageSmoothingEnabled = true; mbx.filter = `blur(${Math.max(0.5, Math.min(W, H) / 1080 * 1.5)}px)`;
  // la máscara está en el espacio del letterbox: se lleva al cuadro y se recorta a la caja
  const mx = (dx / S) * MW, my = (dy / S) * MH, mw = (nw / S) * MW, mh = (nh / S) * MH;
  mbx.drawImage(mSmall, mx + X / W * mw, my + Y / H * mh, cw / W * mw, ch / H * mh, 0, 0, cw, ch);
  mbx.filter = "none"; mbx.globalCompositeOperation = "source-over";
  return { bmp: await createImageBitmap(mBig), x: X, y: Y };
}
