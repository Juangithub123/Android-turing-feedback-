// Efectos que leen píxeles en la CPU: pixel sorting, manchas (detección y dibujo) y la capa Archivo.
import { clamp, hex3 } from "./util.js";
import { HUDCOLS } from "./catalog.js";

const find = (list, k) => list.find(x => x[0] === k) || list[0];
const hashf = (a, b) => { const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return s - Math.floor(s); };

// ======================= pixel sorting =======================
let lineBuf = new Uint32Array(4096), cutBuf = new Uint8Array(4096), idxBuf = new Int32Array(4096);
const rot = { a: document.createElement("canvas"), b: document.createElement("canvas"), c: document.createElement("canvas") };
function keyOf(mode, r, g, b) {
  switch (mode) {
    case "hue": { const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (!d) return 0; let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; if (h < 0) h += 6; return (h * 42.5) | 0; }
    case "sat": { const mx = Math.max(r, g, b); return mx ? ((mx - Math.min(r, g, b)) * 255 / mx) | 0 : 0; }
    case "r": return r; case "g": return g; case "b": return b;
    default: return (r * 0.2126 + g * 0.7152 + b * 0.0722) | 0;
  }
}
// valores de los parámetros animados del sorting en el tiempo t
export function sortParams(p, t) {
  const q = { ang: p.ang, lo: p.lo, hi: p.hi, len: p.len, drift: 0 }, ph = 2 * Math.PI * p.aspeed * t;
  switch (p.anim) {
    case "breath": { const s = Math.sin(ph) * p.aamt * 0.3; q.lo = clamp(p.lo + s, 0, 1); q.hi = clamp(p.hi + s, 0, 1); break; }
    case "spin": q.ang = (p.ang + t * p.aspeed * 90 * (0.3 + p.aamt * 2)) % 360; break;
    case "melt": q.len = p.len * (1 - p.aamt * (0.5 + 0.5 * Math.sin(ph - Math.PI / 2))) + 0.01; break;
    case "drift": q.drift = t * p.aspeed * (0.1 + p.aamt) * 0.5; break;
    case "grow": q.steps = Math.round((8 + p.aamt * 292) * (0.5 - 0.5 * Math.cos(ph))); break; // "Ir ordenando": pasadas de pares e impares
  }
  return q;
}
// img/guide: RGBA de w×h (fila 0 arriba). Devuelve un RGBA nuevo con los tramos ordenados.
export function pixelSort(img, w, h, p, guide, t) {
  const q = sortParams(p, t);
  let ang = ((q.ang % 360) + 360) % 360;
  const exact = [0, 90, 180, 270].find(a => Math.abs(a - ang) < 0.01);
  if (exact !== undefined) { const out = new Uint8ClampedArray(img); sortBuffer(img, out, w, h, exact, p, q, guide); return out; }
  // ángulo libre: se rota la imagen para que la dirección quede horizontal, se ordena y se vuelve a rotar
  const rad = ang * Math.PI / 180, cw = Math.ceil(Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad))), ch = Math.ceil(Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad)));
  const toRot = (src) => { const a = rot.a, b = rot.b; a.width = w; a.height = h; a.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(src.buffer, src.byteOffset, src.length), w, h), 0, 0);
    b.width = cw; b.height = ch; const x = b.getContext("2d", { willReadFrequently: true }); x.imageSmoothingEnabled = false; x.clearRect(0, 0, cw, ch);
    x.translate(cw / 2, ch / 2); x.rotate(-rad); x.drawImage(a, -w / 2, -h / 2); return x.getImageData(0, 0, cw, ch).data; };
  const ri = toRot(img), rg = guide ? new Uint8Array(toRot(guide)) : null, ro = new Uint8ClampedArray(ri);
  sortBuffer(ri, ro, cw, ch, 0, p, q, rg, true);
  const b = rot.b, x = b.getContext("2d"); x.setTransform(1, 0, 0, 1, 0, 0); x.putImageData(new ImageData(ro, cw, ch), 0, 0);
  const c = rot.c; c.width = w; c.height = h; const y = c.getContext("2d", { willReadFrequently: true }); y.imageSmoothingEnabled = false;
  y.putImageData(new ImageData(new Uint8ClampedArray(img), w, h), 0, 0); // fondo: la imagen original (las esquinas fuera de la rotación)
  y.save(); y.translate(w / 2, h / 2); y.rotate(rad); y.drawImage(b, -cw / 2, -ch / 2); y.restore();
  return y.getImageData(0, 0, w, h).data;
}
function sortBuffer(src, out, w, h, ang, p, q, guide, alphaMask = false) {
  const vertical = ang === 90 || ang === 270, n = vertical ? h : w, lines = vertical ? w : h;
  if (lineBuf.length < n) { lineBuf = new Uint32Array(n); cutBuf = new Uint8Array(n); idxBuf = new Int32Array(n); }
  const useG = !!guide, gUse = p.gUse || "both";
  const keySrc = useG && (gUse === "both" || gUse === "key") ? guide : src, cutSrc = useG && (gUse === "both" || gUse === "cuts") ? guide : src, pixSrc = useG && gUse === "pixels" ? guide : src;
  const cutMode = useG && (gUse === "both" || gUse === "cuts") ? "luma" : p.key;
  const lo = Math.round(Math.min(q.lo, q.hi) * 255), hi = Math.round(Math.max(q.lo, q.hi) * 255), edge = p.edge * 255;
  const baseLen = Math.max(2, Math.round(q.len * n)), drift = Math.round(q.drift * n);
  for (let li = 0; li < lines; li++) {
    // índices de la línea en la dirección pedida
    for (let j = 0; j < n; j++) {
      let x, y; if (vertical) { x = li; y = ang === 90 ? j : n - 1 - j; } else { y = li; x = ang === 0 ? j : n - 1 - j; }
      const i = y * w + x, o = i * 4; idxBuf[j] = i;
      const kr = keySrc[o], kg = keySrc[o + 1], kb = keySrc[o + 2], k = keyOf(useG && keySrc === guide ? "luma" : p.key, kr, kg, kb);
      lineBuf[j] = ((k << 24) | (pixSrc[o] << 16) | (pixSrc[o + 1] << 8) | pixSrc[o + 2]) >>> 0;
    }
    for (let j = 0; j < n; j++) { const jj = drift ? ((j + drift) % n + n) % n : j, o = idxBuf[jj] * 4; cutBuf[j] = keyOf(cutMode, cutSrc[o], cutSrc[o + 1], cutSrc[o + 2]); }
    // tramos
    let s = -1, spanN = 0;
    const flush = (a, e) => { // ordena [a,e) partiendo en largos máximos con variación
      let st = a; while (st < e - 1) {
        const ml = Math.max(2, Math.round(baseLen * (1 - p.rand * hashf(li + 0.17, spanN++))));
        const en = Math.min(e, st + ml), sub = lineBuf.subarray(st, en);
        if (q.steps != null) { for (let r = 0, quiet = 0; r < q.steps && quiet < 2; r++) { let sw = false; for (let j = r & 1; j + 1 < sub.length; j += 2) { const x = sub[j], y = sub[j + 1]; if (p.rev ? x < y : x > y) { sub[j] = y; sub[j + 1] = x; sw = true; } } quiet = sw ? 0 : quiet + 1; } }
        else { sub.sort(); if (p.rev) sub.reverse(); }
        for (let j = st; j < en; j++) { const v = lineBuf[j], o = idxBuf[j] * 4; out[o] = (v >>> 16) & 255; out[o + 1] = (v >>> 8) & 255; out[o + 2] = v & 255; }
        st = en;
      } };
    for (let j = 0; j <= n; j++) {
      let inSpan;
      if (j === n) inSpan = false;
      else if (alphaMask && src[idxBuf[j] * 4 + 3] < 250) inSpan = false;
      else if (p.span === "thr") inSpan = cutBuf[j] >= lo && cutBuf[j] <= hi;
      else if (p.span === "edge") { inSpan = true; if (j > 0 && Math.abs(cutBuf[j] - cutBuf[j - 1]) > edge && s >= 0) { flush(s, j); s = j; continue; } }
      else inSpan = true;
      if (inSpan && s < 0) s = j; else if (!inSpan && s >= 0) { flush(s, j); s = -1; }
    }
  }
}

// ======================= manchas =======================
function rgb2hsv(r, g, b) { const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; let h = 0;
  if (d > 1e-6) { h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; if (h < 0) h += 360; } return [h, mx ? d / mx : 0, mx]; }
function morph(src, w, h, grow) { const o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = grow ? 0 : 1;
    for (let yy = y - 1; yy <= y + 1; yy++) for (let xx = x - 1; xx <= x + 1; xx++) { const s = (yy < 0 || xx < 0 || yy >= h || xx >= w) ? 0 : src[yy * w + xx]; if (grow && s) { v = 1; yy = y + 2; break; } if (!grow && !s) { v = 0; yy = y + 2; break; } }
    o[y * w + x] = v; } return o; }
function boxBlur(g, w, h, it) { let a = g, b = new Float32Array(g.length);
  for (let k = 0; k < it; k++) { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, c = 0;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) { s += a[yy * w + xx]; c++; }
      b[y * w + x] = s / c; } [a, b] = [b, a]; } return a; }
export function newBlobState() { return { prev: null, acc: null, list: [], next: 1, trails: new Map(), mask: null, lab: null, dims: [1, 1], frame: null, base: null }; }
// st: estado de la capa; b: parámetros; d: RGBA de bw×bh (imagen o guía); frame: identificador del cuadro.
// k: cuántos treintavos de segundo pasaron desde el cuadro anterior. Memoria, persistencia, estela y velocidad se miden en
// esa unidad, así el resultado no depende de los cuadros por segundo.
export function detectBlobs(st, b, d, bw, bh, frame, k = 1) {
  const mem = Math.pow(b.memory, k), T = (st.clock = frame !== st.frame || !st.base ? (st.clock || 0) + k : st.clock || 0);
  if (frame !== st.frame || !st.base) { st.frame = frame; st.base = { g: st.prev, acc: st.acc, list: st.list, next: st.next, trails: new Map([...st.trails].map(([k, v]) => [k, v.slice()])) }; }
  else { st.prev = st.base.g; st.acc = st.base.acc; st.list = st.base.list; st.next = st.base.next; st.trails = new Map([...st.base.trails].map(([k, v]) => [k, v.slice()])); }
  if (st.acc) st.acc = Float32Array.from(st.acc);
  const n = bw * bh; let g = new Float32Array(n); const val = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = (d[j] * 0.299 + d[j + 1] * 0.587 + d[j + 2] * 0.114) / 255;
  if (b.blur > 0) g = boxBlur(g, bw, bh, Math.round(b.blur));
  if (st.prev && st.prev.length !== n) st.prev = st.acc = null;
  switch (b.src) {
    case "motion": { if (!st.acc) st.acc = new Float32Array(n);
      for (let i = 0; i < n; i++) { const df = st.prev ? Math.min(1, Math.abs(g[i] - st.prev[i]) * 4) : 0; st.acc[i] = Math.max(df, st.acc[i] * mem); val[i] = st.acc[i]; }
      st.prev = g; break; }
    case "bright": case "guide": for (let i = 0; i < n; i++) val[i] = g[i]; break;
    case "dark": for (let i = 0; i < n; i++) val[i] = 1 - g[i]; break;
    case "range": for (let i = 0; i < n; i++) val[i] = g[i] >= b.lo && g[i] <= b.hi ? 1 : 0; break;
    case "sat": for (let i = 0, j = 0; i < n; i++, j += 4) val[i] = rgb2hsv(d[j] / 255, d[j + 1] / 255, d[j + 2] / 255)[1]; break;
    case "color": for (let i = 0, j = 0; i < n; i++, j += 4) { const [hh, s, v] = rgb2hsv(d[j] / 255, d[j + 1] / 255, d[j + 2] / 255);
      const dh = Math.abs(((hh - b.hue + 540) % 360) - 180); val[i] = s >= b.smin && v > 0.12 ? Math.max(0, 1 - dh / b.htol) : 0; } break;
    case "edges": for (let y = 1; y < bh - 1; y++) for (let x = 1; x < bw - 1; x++) { const i = y * bw + x;
      const gx = g[i - bw + 1] + 2 * g[i + 1] + g[i + bw + 1] - g[i - bw - 1] - 2 * g[i - 1] - g[i + bw - 1], gy = g[i + bw - 1] + 2 * g[i + bw] + g[i + bw + 1] - g[i - bw - 1] - 2 * g[i - bw] - g[i - bw + 1];
      val[i] = Math.min(1, Math.hypot(gx, gy) * 1.2); } break;
  }
  let mk = new Uint8Array(n); const thr = b.src === "range" ? 0.5 : b.thr;
  for (let i = 0; i < n; i++) mk[i] = (val[i] >= thr) !== !!b.inv ? 1 : 0;
  for (let k = 0; k < b.clean; k++) mk = morph(mk, bw, bh, false);
  for (let k = 0; k < b.clean + b.grow; k++) mk = morph(mk, bw, bh, true);
  const lab = new Int32Array(n), stk = new Int32Array(n), found = []; let cid = 0;
  for (let i = 0; i < n; i++) { if (!mk[i] || lab[i]) continue; cid++;
    let sp = 0, cnt = 0, sx = 0, sy = 0, x0 = bw, y0 = bh, x1 = 0, y1 = 0; stk[sp++] = i; lab[i] = cid;
    while (sp) { const q = stk[--sp], x = q % bw, y = (q / bw) | 0; cnt++; sx += x; sy += y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && mk[q - 1] && !lab[q - 1]) { lab[q - 1] = cid; stk[sp++] = q - 1; } if (x < bw - 1 && mk[q + 1] && !lab[q + 1]) { lab[q + 1] = cid; stk[sp++] = q + 1; }
      if (y > 0 && mk[q - bw] && !lab[q - bw]) { lab[q - bw] = cid; stk[sp++] = q - bw; } if (y < bh - 1 && mk[q + bw] && !lab[q + bw]) { lab[q + bw] = cid; stk[sp++] = q + bw; } }
    const a = cnt / n; if (a >= b.min && a <= b.maxa) found.push({ cid, x: x0 / bw, y: y0 / bh, w: (x1 - x0 + 1) / bw, h: (y1 - y0 + 1) / bh, cx: sx / cnt / bw, cy: sy / cnt / bh, a }); }
  found.sort((p, q) => q.a - p.a); const keep = found.slice(0, b.max);
  const used = new Set(), next = [], sm = Math.pow(b.smooth, k), jump = b.jump * Math.min(3, Math.max(1, k));
  // se arman todas las parejas posibles y gana la mejor de todas, no la primera: dos manchas que se cruzan no se cambian el número
  const pairs = [], mate = new Map(); for (const f of keep) for (const o of st.list) { const dd = Math.hypot(o.cx + o.vx * k - f.cx, o.cy + o.vy * k - f.cy); if (dd < jump) pairs.push([dd + 0.03 * Math.abs(Math.log((f.a + 1e-5) / (o.a + 1e-5))), f, o]); }
  pairs.sort((a, b) => a[0] - b[0]); for (const [, f, o] of pairs) if (!mate.has(f) && !used.has(o.id)) { mate.set(f, o); used.add(o.id); }
  for (const f of keep) { const best = mate.get(f);
    if (best) { used.add(best.id); const L = q => best[q] * sm + f[q] * (1 - sm);
      next.push({ ...f, id: best.id, vx: best.vx * 0.5 + (f.cx - best.cx) / k * 0.5, vy: best.vy * 0.5 + (f.cy - best.cy) / k * 0.5, x: L("x"), y: L("y"), w: L("w"), h: L("h"), cx: L("cx"), cy: L("cy"), age: best.age + 1, lost: 0 }); }
    else next.push({ ...f, id: st.next++, vx: 0, vy: 0, age: 0, lost: 0 }); }
  for (const o of st.list) if (!used.has(o.id) && o.lost + k <= b.persist + 1e-6) next.push({ ...o, cid: -1, lost: o.lost + k, cx: o.cx + o.vx * k, cy: o.cy + o.vy * k, x: o.x + o.vx * k, y: o.y + o.vy * k });
  st.list = next;
  const live = new Set(st.list.map(f => f.id));
  for (const f of st.list) { const tr = st.trails.get(f.id) || []; tr.push([f.cx, f.cy, T]); while (tr.length > 1 && tr[0][2] <= T - Math.max(1, b.trail) + 1e-6) tr.shift(); st.trails.set(f.id, tr); }
  for (const k of [...st.trails.keys()]) if (!live.has(k)) st.trails.delete(k);
  const keepC = new Map(st.list.filter(f => f.cid > 0).map(f => [f.cid, f]));
  st.mask = new Uint8Array(n); st.lab = new Int32Array(n);
  for (let i = 0; i < n; i++) { const f = keepC.get(lab[i]); if (f) { st.mask[i] = 1; st.lab[i] = f.id; } }
  st.dims = [bw, bh];
}
// las mismas manchas, pero a partir de los objetos que siguió la IA. m: la máscara leída a bw×bh
export function blobsFromObjects(st, b, objs, m, bw, bh, frame, k) {
  const fresh = frame !== st.frame; st.frame = frame; if (fresh) st.clock = (st.clock || 0) + k; const T = st.clock || 0, sm = Math.pow(b.smooth, k), old = new Map(st.list.map(o => [o.id, o]));
  st.list = objs.filter(o => o.lost <= b.persist && o.a >= b.min * 0.2).sort((p, q) => q.a - p.a).slice(0, b.max).map(o => { const w = o.b[2] - o.b[0], h = o.b[3] - o.b[1], n = { id: o.id, cid: 1, x: o.b[0], y: o.b[1], w, h, cx: o.cx, cy: o.cy, a: o.a, vx: o.vx, vy: o.vy, lost: o.lost, age: 1 }, q = old.get(o.id); if (q && fresh) for (const c of ["x", "y", "w", "h", "cx", "cy"]) n[c] = q[c] * sm + n[c] * (1 - sm); else if (q) return q; return n; });
  const ids = new Set(st.list.map(o => o.id)); if (fresh) for (const o of st.list) { const tr = st.trails.get(o.id) || []; tr.push([o.cx, o.cy, T]); while (tr.length > 1 && tr[0][2] <= T - Math.max(1, b.trail) + 1e-6) tr.shift(); st.trails.set(o.id, tr); } for (const q of [...st.trails.keys()]) if (!ids.has(q)) st.trails.delete(q);
  const n = bw * bh; st.dims = [bw, bh]; st.mask = new Uint8Array(n); st.lab = new Int32Array(n); if (!m) return; const small = [...st.list].filter(o => !o.lost).sort((p, q) => p.a - q.a);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const i = y * bw + x; if (m[i * 4] < 100) continue; const u = (x + 0.5) / bw, v = (y + 0.5) / bh; let best = 0, bd = 9; for (const o of small) { if (u < o.x - 0.01 || v < o.y - 0.01 || u > o.x + o.w + 0.01 || v > o.y + o.h + 0.01) continue; const d = Math.hypot((u - o.cx) / o.w, (v - o.cy) / o.h); if (d < bd) { bd = d; best = o.id; } } if (best) { st.mask[i] = 1; st.lab[i] = best; } }
}
const BLOB_INKS = ["#ffb547", "#0078bf", "#ff48b0", "#00a95c", "#ff6c2f", "#765ba7", "#ffe800", "#00838a"];
export const blobColor = (b, id) => b.colMode === "ids" ? BLOB_INKS[(id - 1) % BLOB_INKS.length] : find(HUDCOLS, b.col)[2];
const tmp = { m: document.createElement("canvas"), fx: document.createElement("canvas"), mk: document.createElement("canvas") };
function paintMask(st, b, mode, single) {
  const [bw, bh] = st.dims, c = tmp.m; if (c.width !== bw || c.height !== bh) { c.width = bw; c.height = bh; }
  const x = c.getContext("2d"), img = x.createImageData(bw, bh), a = img.data, cache = new Map();
  for (let y = 0; y < bh; y++) for (let xx = 0; xx < bw; xx++) { const i = y * bw + xx, id = st.lab[i]; if (!id) continue;
    if (mode === "edge" && xx > 0 && y > 0 && xx < bw - 1 && y < bh - 1 && st.lab[i - 1] === id && st.lab[i + 1] === id && st.lab[i - bw] === id && st.lab[i + bw] === id) continue;
    let col = cache.get(id); if (!col) { col = hex3(single || blobColor(b, id)).map(v => Math.round(v * 255)); cache.set(id, col); }
    a[i * 4] = col[0]; a[i * 4 + 1] = col[1]; a[i * 4 + 2] = col[2]; a[i * 4 + 3] = 255; }
  x.putImageData(img, 0, 0); return c;
}
// dibuja las manchas en el lienzo transparente `x` (W×H); img: lienzo con la imagen (para los rellenos)
export function drawBlobs(st, x, W, H, b, seed, img) {
  if (!st.mask) return;
  const u = Math.min(W, H) / 1080, lw = Math.max(1.5, b.lw * 2.6 * u);
  const list = st.list.map(f => ({ ...f, X: f.x * W, Y: f.y * H, Wd: f.w * W, Hd: f.h * H, CX: f.cx * W, CY: f.cy * H, al: f.lost ? 1 - f.lost / (b.persist + 1) : 1, col: blobColor(b, f.id) }));
  x.save();
  if (b.fill !== "none" && img && list.some(f => !f.lost)) {
    const fc = tmp.fx, mc = tmp.mk; if (fc.width !== W || fc.height !== H) { fc.width = W; fc.height = H; mc.width = W; mc.height = H; }
    const f = fc.getContext("2d"), amt = b.famt; f.save(); f.globalCompositeOperation = "source-over"; f.globalAlpha = 1; f.filter = "none"; f.clearRect(0, 0, W, H);
    switch (b.fill) {
      case "invert": f.drawImage(img, 0, 0); f.globalCompositeOperation = "difference"; f.fillStyle = "#fff"; f.fillRect(0, 0, W, H); break;
      case "pixel": { const s = Math.max(2, Math.round((4 + amt * 56) * u)), sw = Math.max(1, Math.round(W / s)), sh = Math.max(1, Math.round(H / s));
        f.imageSmoothingEnabled = true; f.drawImage(img, 0, 0, sw, sh); f.imageSmoothingEnabled = false; f.drawImage(fc, 0, 0, sw, sh, 0, 0, W, H); f.imageSmoothingEnabled = true; break; }
      case "tint": f.drawImage(img, 0, 0); f.globalCompositeOperation = "source-atop"; f.globalAlpha = 0.25 + amt * 0.6; for (const g of list) if (!g.lost) { f.fillStyle = g.col; f.fillRect(g.X, g.Y, g.Wd, g.Hd); } break;
      case "blur": f.filter = `blur(${(3 + amt * 30) * u}px)`; f.drawImage(img, 0, 0); break;
      case "glitch": { const n = 8 + Math.round(amt * 30);
        for (let k = 0; k < n; k++) { const y0 = Math.floor(H * k / n), hh = Math.ceil(H / n) + 1, dx = (hashf(k, seed) - 0.5) * amt * 120 * u; f.drawImage(img, 0, y0, W, hh, dx, y0, W, hh); }
        f.globalCompositeOperation = "screen"; f.globalAlpha = 0.5; f.filter = "hue-rotate(90deg)"; f.drawImage(fc, (4 + amt * 10) * u, 0); break; }
      case "zoom": { const z = 1.6 + amt * 2.4; for (const g of list) { if (g.lost) continue; const sw = g.Wd / z, sh = g.Hd / z; f.drawImage(img, g.CX - sw / 2, g.CY - sh / 2, sw, sh, g.X, g.Y, g.Wd, g.Hd); } break; }
      case "spot": f.fillStyle = `rgba(5,6,8,${0.45 + amt * 0.5})`; f.fillRect(0, 0, W, H); break;
    }
    f.restore();
    const m = mc.getContext("2d"); m.save(); m.clearRect(0, 0, W, H); m.fillStyle = "#fff";
    if (b.fshape === "mask") { m.imageSmoothingEnabled = true; m.filter = `blur(${2 * u}px)`; m.drawImage(paintMask(st, b, "fill", "#ffffff"), 0, 0, W, H); m.filter = "none"; }
    else for (const g of list) if (!g.lost) m.fillRect(g.X, g.Y, g.Wd, g.Hd);
    m.restore();
    f.save(); f.globalCompositeOperation = b.fill === "spot" ? "destination-out" : "destination-in"; f.drawImage(mc, 0, 0); f.restore();
    x.drawImage(fc, 0, 0);
  }
  if (b.view !== "none") { x.imageSmoothingEnabled = b.view === "soft"; x.globalAlpha = b.view === "soft" ? 0.45 : 0.3; x.drawImage(paintMask(st, b, "fill"), 0, 0, W, H); x.globalAlpha = 1; x.imageSmoothingEnabled = true; }
  if (b.trail > 1) { x.lineWidth = lw; x.lineCap = "round";
    for (const g of list) { const t = st.trails.get(g.id); if (!t || t.length < 2) continue; x.strokeStyle = g.col;
      for (let i = 1; i < t.length; i++) { x.globalAlpha = (i / t.length) * g.al; x.beginPath(); x.moveTo(t[i - 1][0] * W, t[i - 1][1] * H); x.lineTo(t[i][0] * W, t[i][1] * H); x.stroke(); } }
    x.globalAlpha = 1; }
  if (b.links !== "none" && list.length) { x.lineWidth = lw * 0.8; const D = b.linkDist * Math.hypot(W, H), seg = (p, q, al) => { x.globalAlpha = al; x.strokeStyle = p.col; x.beginPath(); x.moveTo(p.CX, p.CY); x.lineTo(q.CX, q.CY); x.stroke(); };
    if (b.links === "chain") { const s = [...list].sort((p, q) => p.CX - q.CX); for (let i = 1; i < s.length; i++) seg(s[i - 1], s[i], 0.75 * s[i].al); }
    else if (b.links === "near") { for (const p of list) { let o = null, bd = 1e9; for (const q of list) { if (q === p) continue; const dd = Math.hypot(q.CX - p.CX, q.CY - p.CY); if (dd < bd) { bd = dd; o = q; } } if (o) seg(p, o, 0.75 * p.al); } }
    else if (b.links === "center") { const c = { CX: W / 2, CY: H / 2 }; for (const p of list) seg(p, c, 0.6 * p.al); }
    else { for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) { const dd = Math.hypot(list[i].CX - list[j].CX, list[i].CY - list[j].CY);
      if (dd <= D) seg(list[i], list[j], (b.links === "plexus" ? 1 - dd / D : 0.75) * Math.min(list[i].al, list[j].al)); } }
    x.globalAlpha = 1; }
  if (b.style === "contour") { x.imageSmoothingEnabled = false; x.drawImage(paintMask(st, b, "edge"), 0, 0, W, H); x.imageSmoothingEnabled = true; }
  x.lineWidth = lw;
  for (const g of list) { x.globalAlpha = g.al; x.strokeStyle = g.col; x.beginPath();
    if (b.style === "rect") x.rect(g.X, g.Y, g.Wd, g.Hd);
    else if (b.style === "corners") { const l = Math.min(g.Wd, g.Hd) * 0.3;
      for (const [cx, cy, sx, sy] of [[g.X, g.Y, 1, 1], [g.X + g.Wd, g.Y, -1, 1], [g.X + g.Wd, g.Y + g.Hd, -1, -1], [g.X, g.Y + g.Hd, 1, -1]]) { x.moveTo(cx, cy + sy * l); x.lineTo(cx, cy); x.lineTo(cx + sx * l, cy); } }
    else if (b.style === "circle") x.ellipse(g.CX, g.CY, Math.max(2, g.Wd / 2), Math.max(2, g.Hd / 2), 0, 0, Math.PI * 2);
    else if (b.style === "cross") { const l = 20 * u; x.moveTo(g.CX - l, g.CY); x.lineTo(g.CX + l, g.CY); x.moveTo(g.CX, g.CY - l); x.lineTo(g.CX, g.CY + l); x.rect(g.CX - l * 0.45, g.CY - l * 0.45, l * 0.9, l * 0.9); }
    x.stroke(); }
  x.globalAlpha = 1;
  const font = fs => `500 ${fs}px "Martian Mono",ui-monospace,monospace`;
  if (b.labels !== "none") { const fs = Math.round(20 * u * b.lsize); x.font = font(fs); x.textBaseline = "bottom"; x.textAlign = "left";
    for (const g of list) { let s = (b.ltext ? b.ltext.toUpperCase() + " " : "") + String(g.id).padStart(3, "0");
      if (b.labels === "coords" || b.labels === "full") s += "  " + g.cx.toFixed(2) + " " + g.cy.toFixed(2);
      if (b.labels === "full") s += "  A" + (g.a * 100).toFixed(1) + "%  V" + (Math.hypot(g.vx, g.vy) * 100).toFixed(1);
      x.globalAlpha = g.al; x.fillStyle = g.col; x.fillText(s, g.X, g.Y - 3 * u); }
    x.globalAlpha = 1; }
  if (b.panel) { const fs = Math.round(20 * u * b.lsize), lh = fs * 1.5, m = Math.round(40 * u), rows = list.filter(f => !f.lost).slice(0, 8);
    x.font = font(fs); x.textAlign = "right"; x.textBaseline = "top"; x.fillStyle = find(HUDCOLS, b.col)[2];
    x.fillText("TRACKING · " + String(rows.length).padStart(2, "0"), W - m, m);
    rows.forEach((f, i) => { x.fillStyle = f.col; x.fillText(String(f.id).padStart(3, "0") + "  " + f.cx.toFixed(2) + " " + f.cy.toFixed(2) + "  " + (f.a * 100).toFixed(1) + "%", W - m, m + lh * (i + 1.3)); }); }
  x.restore();
}

// ======================= capa Archivo =======================
export function fmtDate(d) { const z = n => String(n).padStart(2, "0"); return d.getFullYear() + "." + z(d.getMonth() + 1) + "." + z(d.getDate()) + "  " + z(d.getHours()) + ":" + z(d.getMinutes()); }
export function fmtGps(g) { const f = (v, p, n) => Math.abs(v).toFixed(4) + "° " + (v >= 0 ? p : n); return f(g[0], "N", "S") + "  " + f(g[1], "E", "O"); }
function fmtTc(t, fps) { const z = n => String(n).padStart(2, "0"); const s = Math.floor(t); return z(Math.floor(s / 3600)) + ":" + z(Math.floor(s / 60) % 60) + ":" + z(s % 60) + ":" + z(Math.floor((t - s) * fps)); }
// meta: {date, gps}; t: segundos desde el inicio del tramo; isVideo
export function drawHud(x, W, H, h, meta, t, frame, fps, isVideo) {
  const u = Math.min(W, H) / 1080 * h.size, col = find(HUDCOLS, h.col)[2], m = Math.round(48 * u), fs = Math.round(27 * u);
  x.save(); x.fillStyle = col; x.strokeStyle = col; x.lineWidth = Math.max(1, 2 * u);
  if (h.corners) { const l = 34 * u, p = m * 0.6; x.beginPath();
    [[p, p, 1, 1], [W - p, p, -1, 1], [W - p, H - p, -1, -1], [p, H - p, 1, -1]].forEach(([cx, cy, sx, sy]) => { x.moveTo(cx, cy + sy * l); x.lineTo(cx, cy); x.lineTo(cx + sx * l, cy); }); x.stroke(); }
  const lines = [];
  if (h.txt) lines.push(h.txt.toUpperCase());
  if (h.date && meta && meta.date) lines.push(fmtDate(new Date(meta.date.getTime() + (isVideo ? t * 1000 : 0))));
  if (h.gps && meta && meta.gps) lines.push(fmtGps(meta.gps));
  if (h.tc && isVideo) lines.push("TC " + fmtTc(t, fps) + "   FR " + String(frame).padStart(4, "0"));
  x.font = `500 ${fs}px "Martian Mono",ui-monospace,monospace`; x.textBaseline = "alphabetic";
  const lh = fs * 1.55, right = h.pos.endsWith("r"), top = h.pos.startsWith("t");
  x.textAlign = right ? "right" : "left";
  const X = right ? W - m : m, Y0 = top ? m + fs : H - m - (lines.length - 1) * lh;
  lines.forEach((s, i) => x.fillText(s, X, Y0 + i * lh));
  x.restore();
}
