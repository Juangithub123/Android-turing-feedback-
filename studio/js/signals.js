// Señales: qué mueve cada control de una capa. L.anim[clave] puede ser
//   { s, f, a, p }                          onda (como siempre): se suma alrededor del valor del control
//   { src: "map", id, lo, hi, g }           mapa: el valor cambia en cada píxel según una guía de más arriba
//   { src: "val", of, lo, hi, g, sm }       un número por cuadro: ver VALUES
//   { src: "keys", k: [[segundos, valor]], e }  keyframes
// lo/hi: valor del control cuando la señal vale 0 y 1 (puede ser al revés). g: curva. sm: suavizado en el tiempo.
import { clamp } from "./util.js";
import { DEFS } from "./catalog.js";

// ---------- qué controles aceptan un mapa ----------
// Tienen que leerse en el shader final de la capa; los que se usan en pasadas previas (radios, umbrales) solo aceptan números.
const FINAL = { halation: "amt ring sat", glow: "amt sat", flare: "amt streak", echo: "decay zoom rot dx dy hue", slitscan: "dur pos curve", tdisp: "dur curve", lut: "amt", mblur: "amt", depthfx: "amt focus range lines", lightfx: "amt hue spread planes relief shine thr grain glow" };
const SINGLE = "grade grain dispersion vignette sharpen riso dither glitch displace xform curves risosep fieldsort".split(" ");
const NOT = { glitch: "speed seed block", dispersion: "steps", riso: "hsize", risosep: "hsize n", vignette: "", grain: "" };
export function mapKeys(type) {
  if (FINAL[type]) return FINAL[type].split(" ");
  if (!SINGLE.includes(type)) return [];
  const no = (NOT[type] || "").split(" "); return DEFS[type].params.filter(d => d.t === "r" && !no.includes(d.k)).map(d => d.k);
}
export const isTimed = a => !!a && (!a.src || a.src === "keys" || (a.src === "val" && a.of === "clip"));

// ---------- valores ----------
export const VALUES = [["clip", "Avance del video"], ["pt:x", "Punto trackeado: X"], ["pt:y", "Punto trackeado: Y"]];
export const BLOB_VALUES = [["count", "cantidad"], ["x", "X de la mayor"], ["y", "Y de la mayor"], ["size", "tamaño de la mayor"], ["speed", "velocidad"]];
// 0..1 a partir de la lista de manchas de este cuadro
export function blobValue(list, what) {
  const live = (list || []).filter(b => !b.lost); if (what === "count") return Math.min(1, live.length / 10);
  if (!live.length) return null; const b = live.reduce((p, q) => q.a > p.a ? q : p);
  return what === "x" ? b.cx : what === "y" ? b.cy : what === "size" ? Math.min(1, Math.sqrt(b.a) * 1.6) : Math.min(1, Math.max(...live.map(q => Math.hypot(q.vx, q.vy))) * 40);
}
export const curve = (v, g) => Math.pow(clamp(v, 0, 1), g || 1);

// ---------- keyframes ----------
export function keyAt(a, t) {
  const K = a.k; if (!K || !K.length) return null; if (t <= K[0][0]) return K[0][1]; const n = K.length; if (t >= K[n - 1][0]) return K[n - 1][1];
  let i = 0; while (i < n - 2 && K[i + 1][0] <= t) i++; let u = (t - K[i][0]) / Math.max(1e-6, K[i + 1][0] - K[i][0]);
  if (a.e === "step") u = 0; else if (a.e !== "lin") u = u * u * (3 - 2 * u); return K[i][1] + (K[i + 1][1] - K[i][1]) * u;
}
export const KEY_TOL = 0.04;
export function setKey(a, t, v) { const q = a.k.find(x => Math.abs(x[0] - t) < KEY_TOL); if (q) q[1] = v; else { a.k.push([+t.toFixed(3), v]); a.k.sort((x, y) => x[0] - y[0]); } }
export function dropKey(a, t) { a.k = a.k.filter(x => Math.abs(x[0] - t) >= KEY_TOL); }
