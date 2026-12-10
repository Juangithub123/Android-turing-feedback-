// Recorre la pila de capas de arriba hacia abajo sobre el cuadro encuadrado.
// - Capas de imagen: su resultado pasa a la siguiente. Capas en modo guía: guardan su mapa y no cambian la imagen.
// - Máscara: cualquier capa puede limitarse a un rango de una guía (o de su propia luz).
// - En fotos quietas cada capa guarda su resultado (caché): al editar una capa solo se recalculan esa y las de abajo.
// - La IA corre en segundo plano en la vista previa (se usa el último mapa) y en orden al exportar.
import { DEFS, BLENDS, INKS } from "./catalog.js";
import { hex3, clamp, now } from "./util.js";
const hexOf = k => (INKS.find(i => i[0] === k) || INKS[1])[2];
const hashStr = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
import { pixelSort, detectBlobs, drawBlobs, newBlobState, drawHud } from "./cpu.js";
import * as ML from "./ml.js";

const PDEF = {}; for (const t in DEFS) { PDEF[t] = {}; for (const d of DEFS[t].params) if (d.k) PDEF[t][d.k] = d; }
const SINGLE = new Set(["grade", "grain", "dispersion", "vignette", "sharpen", "riso", "dither", "glitch", "displace", "g_key", "g_edges", "g_grad"]);
const seedOf = id => { let h = 7; for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 9973; return h / 97; };
const isVideoish = f => f.isVideo || f.live;

// ---------- animación de parámetros ----------
// anim[k] = { s: forma, f: ciclos por segundo, a: amplitud (0..1 del rango), p: fase (0..1) }
function wave(s, x) {
  const fr = x - Math.floor(x);
  switch (s) {
    case "tri": return 1 - 4 * Math.abs(fr - 0.5);
    case "saw": return 2 * fr - 1;
    case "sq": return fr < 0.5 ? 1 : -1;
    case "step": { const i = Math.floor(x); const r = Math.sin(i * 127.1 + 311.7) * 43758.5453; return 2 * (r - Math.floor(r)) - 1; }
    case "noise": { const i = Math.floor(x), f = fr * fr * (3 - 2 * fr), h = n => { const r = Math.sin(n * 127.1 + 311.7) * 43758.5453; return 2 * (r - Math.floor(r)) - 1; }; return h(i) * (1 - f) + h(i + 1) * f; }
    default: return Math.sin(2 * Math.PI * x);
  }
}
export function evalParams(L, t, animating) {
  const p = { ...L.p };
  if (animating && L.anim) for (const k in L.anim) { const a = L.anim[k], d = PDEF[L.type][k]; if (!a || !d || d.t !== "r") continue;
    p[k] = clamp(p[k] + wave(a.s, t * a.f + a.p) * a.a * (d.max - d.min) * 0.5, d.min, d.max); }
  return p;
}
export const isAnimated = L => L.on && ((L.anim && Object.keys(L.anim).length > 0) || DEFS[L.type].time || (L.type === "pixelsort" && L.p.anim !== "none") || (L.type === "g_grad" && L.p.noise > 0 && L.p.nspeed > 0));
function uniformsFor(L, p) {
  const u = {};
  for (const d of DEFS[L.type].params) { if (!d.k || d.t === "x" || d.t === "g" || d.t === "h") continue; const v = p[d.k];
    if (d.t === "c") { const o = d.opts.find(x => x[0] === v) || d.opts[0]; u["u_" + d.k] = o[2] ? hex3(o[2]) : d.opts.indexOf(o); }
    else if (d.t === "s") u["u_" + d.k] = v ? 1 : 0; else u["u_" + d.k] = +v; }
  return u;
}
const levelsFor = (rad, W, H) => clamp(Math.ceil(Math.log2(Math.max(2, (0.004 + rad * 0.07) * Math.min(W, H)) / 1.5)), 1, 8);

export class Renderer {
  constructor(E) {
    this.E = E; this.st = new Map(); this.cache = new Map(); this.frameTex = []; this.base = null;
    this.ov = document.createElement("canvas"); this.img = document.createElement("canvas");
    this.onAsync = () => { }; this.times = {}; this.asyncVer = new Map(); this.allowHeavyPreview = false;
    E.on("restored", () => this.reset());
  }
  reset() { // estado entre cuadros (eco, movimiento, manchas, clones, IA)
    for (const s of this.st.values()) for (const k in s) if (s[k] && s[k].t && s[k].fb !== undefined) this.E.destroy(s[k]);
    this.st.clear(); this.clearCache();
  }
  clearCache() { for (const c of this.cache.values()) this.E.destroy(c.tex); this.cache.clear(); if (this.base) { this.E.destroy(this.base.tex); this.base = null; } }
  _state(id) { let s = this.st.get(id); if (!s) { s = {}; this.st.set(id, s); } return s; }
  _tmp(w, h, fmt) { const t = this.E.tex(w, h, fmt); this.frameTex.push(t); return t; }
  _persist(s, name, w, h) { if (s[name] && (s[name].w !== w || s[name].h !== h)) { this.E.destroy(s[name]); s[name] = null; } if (!s[name]) { s[name] = this.E.tex(w, h); this.E.live.delete(s[name]); } return s[name]; }

  // f: { srcTex, srcW, srcH, view:{cx,cy,sw,sh,angle}, mirror, W, H, stack, t, frame, fps, animating, sync, isVideo, live,
  //      still, srcKey, meta, viewGuide, bypass, post(ctx,W,H)→bool, subframes:[{tex,view}] (mezcla de hyperlapse) }
  async render(f) {
    const E = this.E, { W, H } = f;
    for (const t of this.frameTex) E.release(t); this.frameTex = [];
    const caching = f.still && !f.animating;
    // 1) encuadre
    const vkey = JSON.stringify([f.srcKey, f.view, f.mirror, W, H]);
    let cur;
    if (caching && this.base && this.base.key === vkey && this.base.tex.w === W && this.base.tex.h === H) cur = this.base.tex;
    else {
      const target = caching ? this._cacheTex("__base", W, H) : this._tmp(W, H);
      this._view(f.srcTex, f.srcW, f.srcH, f.view, f.mirror, target);
      if (f.subframes && f.subframes.length) { // promedio de cuadros intermedios (hyperlapse)
        let acc = target;
        f.subframes.forEach((s, j) => { const v = this._tmp(W, H); this._view(s.tex, f.srcW, f.srcH, s.view, f.mirror, v); const n = this._tmp(W, H); E.pass("accum", n, { uW: 1 / (j + 2) }, { uIn: v, uA: acc }); acc = n; });
        cur = acc;
      } else cur = target;
      if (caching) this.base = { key: vkey, tex: target };
    }
    if (f.bypass) return cur;
    // 2) capas
    const guides = new Map(), gkeys = new Map(); let key = vkey;
    for (const L of f.stack) {
      if (!L.on || !DEFS[L.type]) continue;
      if (DEFS[L.type].video && !isVideoish(f)) continue;
      const p = evalParams(L, f.t, f.animating);
      const refs = [L.mask && L.mask.src, p.g].filter(x => x && x !== "none" && x !== "luma");
      const prevKey = key;
      key = JSON.stringify([key, L.type, L.p, L.op, L.blend, L.out, L.mask, refs.map(r => gkeys.get(r) || ""), this.asyncVer.get(L.id) || 0, isAnimated(L) && f.animating ? f.t : 0]);
      f.inKey = f.still ? hashStr(prevKey) : f.frameKey;
      const t0 = now();
      let out;
      if (caching) {
        const c = this.cache.get(L.id);
        if (c && c.key === key && c.tex.w === W && c.tex.h === H) out = c.tex;
        else { out = this._cacheTex(L.id, W, H); await this._layer(L, p, cur, out, guides, f); this.cache.get(L.id).key = key; }
      } else { out = this._tmp(W, H); await this._layer(L, p, cur, out, guides, f); }
      this.times[L.id] = now() - t0;
      if (L.out === "guide") { guides.set(L.id, out); gkeys.set(L.id, key); } else cur = out;
    }
    // 3) superposición final (marcador del punto seguido)
    if (f.post) {
      const c = this._ovCanvas(W, H), x = c.getContext("2d"); x.clearRect(0, 0, W, H);
      if (f.post(x, W, H)) { const ot = this._tmp(W, H); E.upload(ot, c); const n = this._tmp(W, H); E.pass("over", n, this._common(f, 0), { uIn: cur, uA: ot }); cur = n; }
    }
    if (f.viewGuide && guides.has(f.viewGuide)) return guides.get(f.viewGuide);
    return cur;
  }
  _cacheTex(id, W, H) { let c = this.cache.get(id); if (c && (c.tex.w !== W || c.tex.h !== H)) { this.E.destroy(c.tex); c = null; }
    if (!c) { const tex = this.E.tex(W, H); this.E.live.delete(tex); c = { key: null, tex }; this.cache.set(id, c); } return c.tex; }
  _ovCanvas(W, H) { const c = this.ov; if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } return c; }
  _view(src, sw, sh, v, mirror, target) {
    const k = target.w / v.sw;
    this.E.pass("view", target, { uSrcSize: [sw, sh], uCenter: [v.cx, v.cy], uK: k, uAng: v.angle || 0, uMirror: mirror ? 1 : 0 }, { uSrc: src });
  }
  _common(f, seed) { return { uU: Math.min(f.W, f.H) / 1080, uT: f.t, uFrame: f.frame || 0, uSeed: seed, uOp: 1, uBlend: 0, uMaskMode: 0 }; }
  _wrapU(L, f, guides) {
    const u = this._common(f, seedOf(L.id)), s = {};
    if (L.out !== "guide") {
      u.uOp = L.op; u.uBlend = Math.max(0, BLENDS.findIndex(b => b[0] === L.blend));
      const m = L.mask || {};
      if (m.src === "luma") u.uMaskMode = 2;
      else if (m.src && m.src !== "none" && guides.has(m.src)) { u.uMaskMode = 1; s.uMaskTex = guides.get(m.src); }
      if (u.uMaskMode) { u.uMaskLo = m.lo; u.uMaskHi = m.hi; u.uMaskSoft = m.soft; u.uMaskInv = m.inv ? 1 : 0; }
    }
    return [u, s];
  }
  // texto para la interfaz: qué capas guía están antes de una capa (las que puede usar)
  async _layer(L, p, cur, out, guides, f) {
    const E = this.E, { W, H } = f, [wu, ws] = this._wrapU(L, f, guides), u = { ...wu, ...uniformsFor(L, p) }, s = { uIn: cur, ...ws };
    const guide = p.g && guides.get(p.g);
    if (SINGLE.has(L.type)) { if (L.type === "displace") { s.uGuide = guide || cur; u.uHasGuide = guide ? 1 : 0; } E.pass(L.type, out, u, s); return; }
    const st = this._state(L.id);
    switch (L.type) {
      case "halation": { const pyr = E.pyramid(cur, levelsFor(p.rad, W, H), { name: "bright", uniforms: { uThr: p.thr, uKnee: p.knee, uGray: 1, uSat: 1 } }); this.frameTex.push(pyr); E.pass("halation", out, u, { ...s, uA: pyr }); return; }
      case "glow": { const pre = p.mode === "glow" ? { name: "bright", uniforms: { uThr: p.thr, uKnee: p.knee, uGray: 0, uSat: 1 } } : null;
        const pyr = E.pyramid(cur, levelsFor(p.rad, W, H) + (p.mode === "fog" ? 2 : 0), pre); this.frameTex.push(pyr); E.pass("glow", out, u, { ...s, uA: pyr }); return; }
      case "blur": {
        if (p.mode === "gauss") { const pyr = E.pyramid(cur, levelsFor(p.rad * 0.6, W, H)); this.frameTex.push(pyr); E.pass("blur", out, u, { ...s, uA: pyr }); return; }
        const tmp = this._tmp(W, H); E.pass("blurdir", tmp, { uMode: p.mode === "motion" ? 1 : 2, uLen: p.rad * 0.12, uAng: p.ang * Math.PI / 180, uC: [p.x, p.y] }, { uIn: cur });
        E.pass("blur", out, u, { ...s, uA: tmp }); return; }
      case "flare": {
        if (p.src === "point") { E.pass("flarePoint", out, u, s); return; }
        const b1 = this._tmp(W, H); E.pass("bright", b1, { uThr: p.thr, uKnee: 0.08, uGray: 0, uSat: 1 }, { uIn: cur });
        const q2 = this._tmp(W >> 1, H >> 1, "rgba16f"); E.pass("down", q2, { uHalf: [0.5 / W, 0.5 / H] }, { uIn: b1 });
        const q4 = this._tmp(W >> 2, H >> 2, "rgba16f"); E.pass("down", q4, { uHalf: [0.5 / q2.w, 0.5 / q2.h] }, { uIn: q2 });
        const g = this._tmp(q4.w, q4.h, "rgba16f"); E.pass("ghosts", g, { uGhosts: p.ghosts, uSpacing: p.spacing, uHalo: p.halo, uHaloR: p.haloR, uChroma: p.chroma }, { uIn: q4 });
        const gb = E.pyramid(g, 2); this.frameTex.push(gb);
        let sk = q4; for (const k of [1, 3, 9, 27]) { const n = this._tmp(q4.w, q4.h, "rgba16f"); E.pass("streak", n, { uStep: k * (0.3 + p.slen * 1.4) }, { uIn: sk }); sk = n; }
        E.pass("flare", out, u, { ...s, uA: gb, uB: sk }); return; }
      case "echo": {
        const prev = st.echo && st.echo.w === W && st.echo.h === H ? st.echo : null;
        E.pass("echo", out, { ...u, uHasA: prev && f.animating ? 1 : 0 }, { ...s, uA: prev || cur });
        if (f.animating) { const keep = this._persist(st, "echo", W, H); E.pass("copy", keep, {}, { uIn: out }); }
        return; }
      case "g_motion": {
        const hasPrev = st.prev && st.prev.w === W && st.prev.h === H;
        const tmp = this._tmp(W, H); E.pass("g_motion", tmp, { ...u, uHasA: hasPrev ? 1 : 0 }, { uIn: cur, uA: hasPrev ? st.prev : cur, uB: hasPrev ? st.acc : cur });
        if (p.blur > 0) { const pyr = E.pyramid(tmp, Math.max(1, Math.round(p.blur * 4))); this.frameTex.push(pyr); E.pass("blur", out, { ...this._common(f, 0) }, { uIn: tmp, uA: pyr }); }
        else E.pass("copy", out, {}, { uIn: tmp });
        if (f.animating || f.isVideo) { E.pass("copy", this._persist(st, "prev", W, H), {}, { uIn: cur }); E.pass("copy", this._persist(st, "acc", W, H), {}, { uIn: tmp }); }
        return; }
      case "g_depth": return this._depth(L, p, cur, out, f, st, u);
      case "g_seg": return this._seg(L, p, cur, out, f, st, u);
      case "pixelsort": {
        const k = +p.res || 1, w = Math.max(8, Math.round(W * k)), h = Math.max(8, Math.round(H * k));
        const img = E.readScaled(cur, w, h), gd = guide ? E.readScaled(guide, w, h) : null;
        const res = pixelSort(img, w, h, p, gd, f.t);
        const ft = this._tmp(w, h); E.upload(ft, res, w, h); E.pass("over", out, u, { ...s, uA: ft }); return; }
      case "blobs": {
        st.blob ||= newBlobState();
        const srcT = p.src === "guide" ? (guide || cur) : cur, bw = Math.round(p.res), bh = Math.max(4, Math.round(bw * H / W));
        detectBlobs(st.blob, p.src === "guide" ? { ...p, src: "guide" } : p, E.readScaled(srcT, bw, bh), bw, bh, f.frameKey);
        const c = this._ovCanvas(W, H), x = c.getContext("2d"); x.clearRect(0, 0, W, H);
        let imgC = null; if (p.fill !== "none") imgC = this._toCanvas(cur);
        drawBlobs(st.blob, x, W, H, p, f.frame || 0, imgC);
        const ot = this._tmp(W, H); E.upload(ot, c); E.pass("over", out, u, { ...s, uA: ot }); return; }
      case "hud": {
        const c = this._ovCanvas(W, H), x = c.getContext("2d"); x.clearRect(0, 0, W, H);
        drawHud(x, W, H, p, f.meta, f.tSrc != null ? f.tSrc : f.t, f.frame || 0, f.fps || 30, isVideoish(f));
        const ot = this._tmp(W, H); E.upload(ot, c); E.pass("over", out, u, { ...s, uA: ot }); return; }
      case "clones": return this._clones(L, p, cur, out, f, st, u, s);
    }
    E.pass("copy", out, {}, { uIn: cur });
  }
  _toCanvas(t) { const c = this.img; if (c.width !== t.w || c.height !== t.h) { c.width = t.w; c.height = t.h; }
    const px = this.E.read(t); c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.length), t.w, t.h), 0, 0); return c; }

  // ---------- IA: profundidad ----------
  async _depth(L, p, cur, out, f, st, u) {
    const E = this.E, key = p.model === "fast" ? "depthFast" : "depth", res = +p.mres || 266;
    const fk = f.inKey + "|" + key + "|" + res;
    const want = st.depthKey !== fk && (!f.sync || !st.map || ((f.frame || 0) % Math.max(1, p.every | 0, f.mlEvery || 1) === 0) || !isVideoish(f));
    if (want) {
      const [mw, mh] = ML.depthInputSize(key, f.W, f.H, res), rgba = E.readScaled(cur, mw, mh);
      const job = ML.depthRaw(key, rgba, mw, mh).then(r => {
        const live = isVideoish(f) && st.map;
        let lo = r.lo, hi = r.hi; if (live && st.lo != null) { lo = st.lo + (lo - st.lo) * 0.3; hi = st.hi + (hi - st.hi) * 0.3; } st.lo = lo; st.hi = hi;
        const n = r.w * r.h, k = 1 / Math.max(1e-6, hi - lo), tw = clamp(p.temporal, 0, 0.9), blend = isVideoish(f) && st.raw && st.raw.length === n && tw > 0;
        const v = new Float32Array(n); for (let i = 0; i < n; i++) { let x = (r.data[i] - lo) * k; x = x < 0 ? 0 : x > 1 ? 1 : x; v[i] = blend ? st.raw[i] * tw + x * (1 - tw) : x; }
        st.raw = v; const px = new Uint8Array(n * 4); for (let i = 0, j = 0; i < n; i++, j += 4) { const b = (v[i] * 255) | 0; px[j] = px[j + 1] = px[j + 2] = b; px[j + 3] = 255; }
        if (!st.map || st.map.w !== r.w || st.map.h !== r.h) { if (st.map) E.destroy(st.map); st.map = E.tex(r.w, r.h); E.live.delete(st.map); }
        E.upload(st.map, px, r.w, r.h); st.depthKey = fk; this.asyncVer.set(L.id, (this.asyncVer.get(L.id) || 0) + 1);
      });
      if (f.sync) await job;
      else if (!st.pending) { st.pending = job.catch(e => console.warn(e)).finally(() => { st.pending = null; this.onAsync(L.id); }); st.depthKey = "pendiente:" + fk; }
    }
    if (!st.map) return this._neutral(out);
    const tmp = p.smooth > 0 ? this._tmp(f.W, f.H) : out;
    E.pass("g_map", tmp, { ...u, uMode: 0, uXf: [1, 1, 0, 0], uOp: 1, uBlend: 0, uMaskMode: 0 }, { uIn: cur, uA: st.map });
    if (p.smooth > 0) { const pyr = E.pyramid(tmp, Math.max(1, Math.round(p.smooth * 5))); this.frameTex.push(pyr); E.pass("blur", out, this._common(f, 0), { uIn: tmp, uA: pyr }); }
  }
  _neutral(out) { this.E.pass("solid", out, { uC: [0.5, 0.5, 0.5, 1] }); } // mapa gris mientras la IA todavía no respondió

  // ---------- IA: segmentación ----------
  async _seg(L, p, cur, out, f, st, u) {
    const E = this.E, S = f.sync ? 480 : 320, fk = f.inKey + "|" + S + "|" + p.target + "|" + p.conf;
    if (st.segKey !== fk && (f.sync || !st.pending) && !(f.sync && st.map && isVideoish(f) && (f.frame || 0) % (f.mlEvery || 1))) {
      const r = Math.min(S / f.W, S / f.H), nw = Math.max(1, Math.round(f.W * r)), nh = Math.max(1, Math.round(f.H * r));
      const lb = ML.letterbox(E.readScaled(cur, nw, nh), nw, nh, S);
      const job = ML.segment(lb.data, S, { conf: p.conf, target: p.target }).then(res => {
        const n = res.MW * res.MH, px = new Uint8Array(n * 4); for (let i = 0, j = 0; i < n; i++, j += 4) { px[j] = px[j + 1] = px[j + 2] = res.mask[i]; px[j + 3] = 255; }
        if (!st.map || st.map.w !== res.MW || st.map.h !== res.MH) { if (st.map) E.destroy(st.map); st.map = E.tex(res.MW, res.MH); E.live.delete(st.map); }
        E.upload(st.map, px, res.MW, res.MH); st.xf = [nw / S, nh / S, lb.dx / S, lb.dy / S]; st.segKey = fk; this.asyncVer.set(L.id, (this.asyncVer.get(L.id) || 0) + 1);
      });
      if (f.sync) await job; else { st.pending = job.catch(e => console.warn(e)).finally(() => { st.pending = null; this.onAsync(L.id); }); st.segKey = "pendiente:" + fk; }
    }
    if (!st.map) return this._neutral(out);
    E.pass("g_map", out, { ...u, uMode: 1, uXf: st.xf, uOp: 1, uBlend: 0, uMaskMode: 0 }, { uIn: cur, uA: st.map });
  }

  // ---------- clones (video): recorte del sujeto y copias atrasadas ----------
  async _clones(L, p, cur, out, f, st, u, s) {
    const E = this.E, { W, H } = f;
    if (!f.sync && !this.allowHeavyPreview) { E.pass("copy", out, {}, { uIn: cur }); return; } // se ven en la vista previa renderizada
    st.buf ||= new Map();
    const frame = f.frame || 0, c = this._toCanvas(cur);
    const S = 480, r = Math.min(S / W, S / H), nw = Math.round(W * r), nh = Math.round(H * r);
    const lb = ML.letterbox(E.readScaled(cur, nw, nh), nw, nh, S);
    const seg = await ML.segment(lb.data, S, { conf: 0.35, target: p.target });
    let cut = null;
    if (seg.dets.length) {
      const mc = (st.mc ||= document.createElement("canvas")); mc.width = seg.MW; mc.height = seg.MH;
      const mx = mc.getContext("2d"), img = mx.createImageData(seg.MW, seg.MH);
      for (let i = 0; i < seg.mask.length; i++) { const a = clamp((seg.mask[i] / 255 - 0.35) / 0.3, 0, 1) * 255; img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255; img.data[i * 4 + 3] = a; }
      mx.putImageData(img, 0, 0);
      let bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9;
      for (const d of seg.dets) { bx0 = Math.min(bx0, (d.x1 - lb.dx) / r); by0 = Math.min(by0, (d.y1 - lb.dy) / r); bx1 = Math.max(bx1, (d.x2 - lb.dx) / r); by1 = Math.max(by1, (d.y2 - lb.dy) / r); }
      const pad = Math.round(0.02 * Math.min(W, H)), X = clamp(Math.floor(bx0) - pad, 0, W - 1), Y = clamp(Math.floor(by0) - pad, 0, H - 1), X1 = clamp(Math.ceil(bx1) + pad, X + 1, W), Y1 = clamp(Math.ceil(by1) + pad, Y + 1, H);
      const cw = X1 - X, ch = Y1 - Y, big = document.createElement("canvas"); big.width = cw; big.height = ch; const bx = big.getContext("2d");
      bx.drawImage(c, X, Y, cw, ch, 0, 0, cw, ch); bx.globalCompositeOperation = "destination-in"; bx.filter = `blur(${Math.max(0.5, Math.min(W, H) / 1080 * 1.5)}px)`;
      const sc = seg.MW / S, mxx = lb.dx * sc, myy = lb.dy * sc, mw = nw * sc, mh = nh * sc;
      bx.drawImage(mc, mxx + X / W * mw, myy + Y / H * mh, cw / W * mw, ch / H * mh, 0, 0, cw, ch);
      cut = { bmp: await createImageBitmap(big), x: X, y: Y };
      st.buf.set(frame, cut);
    }
    for (const k of [...st.buf.keys()]) if (k < frame - p.n * p.delay) { st.buf.get(k).bmp.close(); st.buf.delete(k); }
    const x = c.getContext("2d"), INK = { blue: "#0078bf", pink: "#ff48b0" };
    const tint = (st.tint ||= document.createElement("canvas")), tx = tint.getContext("2d");
    const colorFor = k => p.pal === "amber" ? "#ffb547" : p.pal === "rainbow" ? `hsl(${(k / p.n * 300 + 20) % 360},90%,58%)` : p.pal === "inks" ? hexOf(k % 2 ? p.ink1 : p.ink2) : null;
    for (let k = p.n; k >= 1; k--) {
      const e = st.buf.get(frame - k * p.delay); if (!e) continue;
      const alpha = p.opac * (p.fade ? 1 - (k - 1) / (p.n + 0.5) : 1), col = colorFor(k); let im = e.bmp;
      if (col && p.tintAmt > 0) { tint.width = e.bmp.width; tint.height = e.bmp.height; tx.globalCompositeOperation = "source-over"; tx.globalAlpha = 1; tx.drawImage(e.bmp, 0, 0);
        tx.globalCompositeOperation = "source-atop"; tx.globalAlpha = p.tintAmt; tx.fillStyle = col; tx.fillRect(0, 0, tint.width, tint.height); im = tint; }
      x.globalAlpha = alpha; x.globalCompositeOperation = { normal: "source-over", multiply: "multiply", screen: "screen", difference: "difference" }[p.cblend] || "source-over";
      x.drawImage(im, e.x + p.dx * k * W, e.y + p.dy * k * H);
    }
    x.globalAlpha = 1; x.globalCompositeOperation = "source-over";
    if (p.behind && cut) x.drawImage(cut.bmp, cut.x, cut.y);
    const ot = this._tmp(W, H); E.upload(ot, c); E.pass("over", out, u, { ...s, uA: ot });
  }
}
