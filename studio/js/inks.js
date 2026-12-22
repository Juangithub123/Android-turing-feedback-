// Datos que usan los efectos de impresión y color: paletas, letras del ASCII, difusión de error y LUT .cube.
import { hex3 } from "./util.js";
export const PALETTES = [["gb", "Consola", ["#0f380f", "#306230", "#8bac0f", "#9bbc0f"]], ["cga", "CGA", ["#000000", "#55ffff", "#ff55ff", "#ffffff"]], ["amber", "Ámbar", ["#120900", "#5c3200", "#c87800", "#ffcf6b"]],
  ["riso", "Riso", ["#1d1d1f", "#0078bf", "#ff48b0", "#ff6c2f", "#ffe800", "#f2ecdc"]], ["sunset", "Atardecer", ["#1a1033", "#5b2a86", "#d1495b", "#f79256", "#fbd1a2"]], ["forest", "Bosque", ["#0d1b12", "#24502f", "#6a8f3c", "#c7b45a", "#f2ecdc"]],
  ["bw4", "Grises", ["#000000", "#555555", "#aaaaaa", "#ffffff"]], ["own", "Propia", null]];
export const paletteOf = p => (p.pal === "own" ? [p.c1, p.c2, p.c3, p.c4] : (PALETTES.find(x => x[0] === p.pal) || PALETTES[0])[2]).map(hex3);

// ---------- difusión de error ----------
// Cada punto pasa su error a los vecinos: no se puede en un shader (cada píxel depende del anterior), va en CPU sobre los puntos.
const KERN = { fs: [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]], atk: [[1, 0, 1 / 8], [2, 0, 1 / 8], [-1, 1, 1 / 8], [0, 1, 1 / 8], [1, 1, 1 / 8], [0, 2, 1 / 8]] };
let buf = new Float32Array(0);
export function diffuse(px, w, h, kern, pal, levels, bias) {
  const K = KERN[kern] || KERN.fs, n = w * h, mono = !pal; if (buf.length < n * 3) buf = new Float32Array(n * 3); const b = buf, ch = mono ? 1 : 3, L = Math.max(1, levels - 1), out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) if (mono) b[i] = (px[i * 4] * 0.2126 + px[i * 4 + 1] * 0.7152 + px[i * 4 + 2] * 0.0722) / 255 + bias; else for (let c = 0; c < 3; c++) b[i * 3 + c] = px[i * 4 + c] / 255 + bias;
  for (let y = 0; y < h; y++) { const dir = y & 1 ? -1 : 1; // una línea para cada lado: no deja vetas inclinadas
    for (let q = 0; q < w; q++) { const x = dir > 0 ? q : w - 1 - q, i = y * w + x, o = i * 4; out[o + 3] = 255;
      if (mono) { const v = b[i], r = Math.min(1, Math.max(0, Math.round(v * L) / L)), e = Math.max(-0.6, Math.min(0.6, v - r)); out[o] = out[o + 1] = out[o + 2] = r * 255; for (const [dx, dy, k] of K) { const X = x + dx * dir, Y = y + dy; if (X >= 0 && X < w && Y < h) b[Y * w + X] += e * k; } continue; }
      const R = b[i * 3], G = b[i * 3 + 1], B = b[i * 3 + 2]; let best = pal[0], bd = 9; for (const c of pal) { const d = 0.3 * (R - c[0]) ** 2 + 0.59 * (G - c[1]) ** 2 + 0.11 * (B - c[2]) ** 2; if (d < bd) { bd = d; best = c; } }
      out[o] = best[0] * 255; out[o + 1] = best[1] * 255; out[o + 2] = best[2] * 255; const e = [R - best[0], G - best[1], B - best[2]].map(v => Math.max(-0.5, Math.min(0.5, v)));
      for (const [dx, dy, k] of K) { const X = x + dx * dir, Y = y + dy; if (X >= 0 && X < w && Y < h) { const j = (Y * w + X) * 3; for (let c = 0; c < ch; c++) b[j + c] += e[c] * k; } } } }
  return out;
}
// ---------- letras para el ASCII: de vacío a lleno ----------
export const RAMPS = { classic: " .:-=+*#%@", blocks: " ░▒▓█", dots: " .·•●", code: " .,;!7JYUG#" };
export function glyphs(ramp) {
  const t = [...(RAMPS[ramp] || RAMPS.classic)], c = document.createElement("canvas"), S = 32; c.width = S * 16; c.height = S * 2; const x = c.getContext("2d"); x.fillStyle = "#000"; x.fillRect(0, 0, c.width, c.height); x.fillStyle = "#fff"; x.textAlign = "center"; x.textBaseline = "middle"; x.font = "bold 50px ui-monospace,Menlo,Consolas,monospace";
  t.forEach((g, i) => { x.save(); x.beginPath(); x.rect(i * S, 0, S, S * 2); x.clip(); x.fillText(g, i * S + S / 2, S + 2); x.restore(); }); return { c, n: t.length };
}
// ---------- LUT .cube ----------
export const LUTN = 17; // se guarda a 17 pasos por lado: 15 KB por capa, sin diferencia visible
export function parseCube(txt) {
  let n = 0, lo = [0, 0, 0], hi = [1, 1, 1], name = ""; const v = []; for (const raw of txt.split(/\r?\n/)) { const l = raw.trim(); if (!l || l[0] === "#") continue; const a = l.split(/\s+/);
    if (a[0] === "LUT_3D_SIZE") n = +a[1]; else if (a[0] === "LUT_1D_SIZE") throw new Error("es una LUT 1D; hace falta una 3D"); else if (a[0] === "TITLE") name = l.slice(5).trim().replace(/^"|"$/g, "").slice(0, 40); else if (a[0] === "DOMAIN_MIN") lo = a.slice(1, 4).map(Number); else if (a[0] === "DOMAIN_MAX") hi = a.slice(1, 4).map(Number); else if (/^[-+.\d]/.test(a[0]) && a.length >= 3) v.push(+a[0], +a[1], +a[2]); }
  if (!(n >= 2 && n <= 129) || v.length !== n * n * n * 3 || v.some(q => !Number.isFinite(q))) throw new Error("el archivo .cube está incompleto o dañado");
  const N = LUTN, o = new Uint8Array(N * N * N * 3), at = (r, g, b, c) => v[((b * n + g) * n + r) * 3 + c]; let k = 0;
  for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) { const p = [r, g, b].map((q, i) => Math.min(n - 1, Math.max(0, (q / (N - 1) - lo[i]) / (hi[i] - lo[i] || 1) * (n - 1)))), f = p.map(q => Math.min(n - 2, Math.floor(q))), t = p.map((q, i) => q - f[i]);
    for (let c = 0; c < 3; c++) { let s = 0; for (let m = 0; m < 8; m++) { const d = [m & 1, m >> 1 & 1, m >> 2]; s += at(f[0] + d[0], f[1] + d[1], f[2] + d[2], c) * d.reduce((a, q, i) => a * (q ? t[i] : 1 - t[i]), 1); } o[k++] = Math.min(255, Math.max(0, Math.round(s * 255))); } }
  let s = ""; for (let i = 0; i < o.length; i++) s += String.fromCharCode(o[i]); return { name, data: btoa(s) };
}
export function lutPixels(b64) { const s = atob(b64), N = LUTN, px = new Uint8Array(N * N * N * 4); if (s.length !== N * N * N * 3) return null; // tira: N cuadros de N×N, uno al lado del otro (azul)
  for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) { const i = ((b * N + g) * N + r) * 3, o = (g * N * N + b * N + r) * 4; px[o] = s.charCodeAt(i); px[o + 1] = s.charCodeAt(i + 1); px[o + 2] = s.charCodeAt(i + 2); px[o + 3] = 255; } return px; }
