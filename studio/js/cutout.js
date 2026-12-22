// Recorte tocando la imagen (MobileSAM). it.cut guarda:
//   keys: cuadro → puntos tocados [{x, y, l}] en píxeles del original (l: 1 sumar, 0 restar). Son los keyframes.
//   fr:   cuadro → máscara {w, h, a (0..255), iou, area, key} del tamaño MASK en el lado largo, sobre el cuadro original.
//   low:  cuadro → máscara de baja resolución de SAM (solo keyframes y la punta del seguimiento: sirve para seguir).
// Un keyframe se calcula con sus puntos. Trackear sigue la máscara cuadro a cuadro (caja + punto interior + máscara
// anterior) hasta otro keyframe, el final o hasta que se pierde. Cortar borra el seguimiento hacia un lado.
import * as ML from "./ml.js";
import { seekEl } from "./media.js";
import { openFrames } from "./frames.js";
import { env, SEEK, gridT, gridK, gridRange } from "./motion.js";

export const CUT_STEPS = [["0.0333", "30 por s"], ["0.0667", "15 por s"], ["0.1", "10 por s"], ["0.2", "5 por s"], ["0.5", "2 por s"]];
export const MASK = 384; // lado largo de las máscaras guardadas

export function cutOf(it) {
  const c = it.cut || (it.cut = { step: it.kind === "vid" ? 0.1 : 1, keys: new Map(), fr: new Map(), low: new Map(), rev: 0 });
  c.n = it.kind === "vid" ? Math.max(1, Math.floor((it.dur - 0.02) / c.step) + 1) : 1;
  return c;
}
export const cutT = (it, k) => it.kind === "vid" ? gridT(it, k, cutOf(it).step) : 0;
export const cutK = (it, t) => it.kind === "vid" ? gridK(t, cutOf(it).step) : 0;
export const cutRange = it => it.kind === "vid" ? gridRange(it, cutOf(it).step, cutOf(it).n) : [0, 0];
export const hasCut = it => !!(it && it.cut && it.cut.fr.size);
export const maskDims = it => { const k = MASK / Math.max(it.w, it.h); return [Math.max(1, Math.round(it.w * k)), Math.max(1, Math.round(it.h * k))]; };
export function cutCover(it) { const c = cutOf(it), [a, b] = cutRange(it); let n = 0; for (let k = a; k <= b; k++) if (c.fr.has(k)) n++; return n / (b - a + 1); }
// cambiar cada cuánto se recorta borra lo hecho (los cuadros ya no coinciden)
export function setCutStep(it, s) { const c = cutOf(it); if (c.step === s) return; Object.assign(c, { step: s, keys: new Map(), fr: new Map(), low: new Map() }); c.rev++; cutOf(it); }

// ---------- leer el cuadro (lo lento: una vez por cuadro) ----------
const encs = new Map(); // los últimos cuadros leídos (cada uno ocupa ~4 MB)
const ec = document.createElement("canvas"), ex = ec.getContext("2d", { willReadFrequently: true });
// read(k): de dónde sale el cuadro (los trackeos leen en orden); sin eso se busca en el <video>
export async function encodeAt(it, k, read = null) {
  const id = it.id + ":" + cutOf(it).step + ":" + k; if (encs.has(id)) return encs.get(id);
  let src = it.bitmap; if (it.kind === "vid") { if (read) src = await read(k); else { await seekEl(env.video, cutT(it, k)); src = env.video; } }
  const [w, h] = ML.samSize(it.w, it.h);
  if (ec.width !== w || ec.height !== h) { ec.width = w; ec.height = h; } ex.drawImage(src, 0, 0, w, h);
  const e = await ML.samEncode(ex.getImageData(0, 0, w, h).data, w, h);
  encs.set(id, e); while (encs.size > 3) encs.delete(encs.keys().next().value); return e;
}
export const isEncoded = (it, k) => encs.has(it.id + ":" + cutOf(it).step + ":" + k);
export function forgetEncodings() { encs.clear(); }

// ---------- keyframes ----------
// recalcula la máscara de un cuadro con los puntos que tiene (sin puntos, el cuadro queda vacío)
export async function decodeKey(it, k) {
  const c = cutOf(it), pts = c.keys.get(k);
  if (!pts || !pts.length) { c.keys.delete(k); c.fr.delete(k); c.low.delete(k); c.rev++; return null; }
  const enc = await encodeAt(it, k), f = enc.w / it.w, [mw, mh] = maskDims(it);
  const m = await ML.samDecode(enc, pts.map(p => ({ x: p.x * f, y: p.y * f, l: p.l })), null, null, mw, mh, { whole: pts.length === 1 && pts[0].l === 1 ? { x: pts[0].x / it.w, y: pts[0].y / it.h } : null });
  c.fr.set(k, { w: m.w, h: m.h, a: m.a, iou: m.iou, area: m.area, key: true }); c.low.set(k, m.low); c.rev++;
  return m;
}

// ---------- seguir ----------
// caja de la máscara y un punto bien adentro (el más cercano al centro de masa), en coordenadas del cuadro leído
function shapeOf(m, f) {
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, sx = 0, sy = 0, n = 0;
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (m.a[y * m.w + x] > 127) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; sx += x; sy += y; n++; }
  if (!n) return null;
  let cx = sx / n, cy = sy / n;
  if (m.a[Math.round(cy) * m.w + Math.round(cx)] <= 127) { let bd = 1e18, bx = cx, by = cy;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (m.a[y * m.w + x] > 127) { const d = (x - cx) ** 2 + (y - cy) ** 2; if (d < bd) { bd = d; bx = x; by = y; } }
    cx = bx; cy = by; }
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1, p = 0.1; // la caja un poco más grande: el objeto se mueve
  return { box: [(x0 - bw * p) * f, (y0 - bh * p) * f, (x1 + 1 + bw * p) * f, (y1 + 1 + bh * p) * f], pt: { x: (cx + 0.5) * f, y: (cy + 0.5) * f, l: 1 } };
}
// sigue desde el cuadro `from` (que tiene máscara) hacia dir. onStep(k, máscara, perdido). Devuelve {why, k}:
// why: "key" (llegó a otro keyframe), "end", "lost" (k = donde se perdió, sin guardar), "stop", "none"
export async function trackCut(it, from, dir, onStep, stop, minIou = 0.6) {
  const c = cutOf(it), [a, b] = cutRange(it); let k = from, prev = c.fr.get(from), low = c.low.get(from);
  if (!prev) return { why: "none", k };
  const ks = []; for (let n = from + dir; n >= a && n <= b && !c.keys.has(n); n += dir) ks.push(n);
  const fr = openFrames(it, ks.map(n => cutT(it, n)), { long: ML.SAM, video: env.video }), read = async n => env.frame = await fr.at(Math.abs(n - from) - 1);
  try { for (;;) {
    if (stop()) return { why: "stop", k };
    const n = k + dir; if (n < a || n > b) return { why: "end", k };
    if (c.keys.has(n)) return { why: "key", k: n };
    const enc = await encodeAt(it, n, read), g = shapeOf(prev, enc.w / prev.w); if (!g) return { why: "lost", k: n };
    if (stop()) return { why: "stop", k };
    const m = await ML.samDecode(enc, [g.pt], g.box, low || null, prev.w, prev.h), r = m.area / Math.max(1e-6, prev.area);
    if (m.iou < minIou || m.area < 2e-5 || r > 2.5 || r < 0.4) { onStep(n, m, true); return { why: "lost", k: n }; }
    const e = { w: m.w, h: m.h, a: m.a, iou: m.iou, area: m.area, key: false }; c.fr.set(n, e); c.rev++;
    if (!c.keys.has(k)) c.low.delete(k); c.low.set(n, m.low);
    prev = e; low = m.low; k = n; onStep(n, e, false);
  } } finally { env.frame = null; fr.close(); }
}
// borra el seguimiento desde k (incluido) hacia dir; los keyframes de ese lado también
export function cutAway(it, k, dir) {
  const c = cutOf(it); for (const kk of [...c.fr.keys(), ...c.keys.keys()]) if (dir > 0 ? kk >= k : kk <= k) { c.fr.delete(kk); c.keys.delete(kk); c.low.delete(kk); }
  c.rev++;
}

// ---------- para dibujar ----------
// máscara en el tiempo t del original: la del cuadro más cercano; entre dos recortados, se funden
let last = { id: null };
export function cutMaskAt(it, t) {
  const c = it && it.cut; if (!c || !c.fr.size) return null;
  if (it.kind !== "vid") { const m = c.fr.get(0); return m ? { ...m, id: it.id + ":0:" + c.rev } : null; }
  const x = (t - SEEK) / c.step, k0 = Math.floor(x + 1e-6), fr = x - k0, A = c.fr.get(k0), B = c.fr.get(k0 + 1);
  if (A && B && fr > 0.06 && fr < 0.94 && A.w === B.w) {
    const q = Math.round(fr * 8) / 8, id = it.id + ":" + k0 + ":" + q + ":" + c.rev; if (last.id === id) return last;
    const a = new Uint8Array(A.a.length); for (let i = 0; i < a.length; i++) a[i] = A.a[i] * (1 - q) + B.a[i] * q;
    return last = { w: A.w, h: A.h, a, id };
  }
  const k = fr < 0.5 ? (A ? k0 : B ? k0 + 1 : -1) : (B ? k0 + 1 : A ? k0 : -1); if (k < 0) return null;
  return { ...c.fr.get(k), id: it.id + ":" + k + ":" + c.rev };
}
