// Recorre la pila de capas de arriba hacia abajo sobre el cuadro encuadrado.
// - Capas de imagen: su resultado pasa a la siguiente. Capas en modo guía: guardan su mapa y no cambian la imagen.
// - Máscara: cualquier capa puede limitarse a un rango de una guía (o de su propia luz).
// - En fotos quietas cada capa guarda su resultado (caché): al editar una capa solo se recalculan esa y las de abajo.
// - La IA corre en segundo plano en la vista previa (se usa el último mapa) y en orden al exportar.
import { DEFS, BLENDS, INKS, paramsOf } from "./catalog.js";
import { FUSABLE } from "./shaders.js";
import { diffuse, glyphs, lutPixels, paletteOf, LUTN } from "./inks.js";
import { flowMethods, trackObjects } from "./flow.js";
import { blobValue, curve, isTimed, keyAt, mapKeys } from "./signals.js";
import { hex3, clamp, now } from "./util.js";
const hexOf = k => (INKS.find(i => i[0] === k) || INKS[1])[2];
const hashStr = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
import { gpuSort, autoGpu } from "./gpusort.js";
import { parseISF, isfSource, isfUniforms, passSize } from "./isf.js";
const dateVec = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()]; };
import { pixelSort, detectBlobs, blobsFromObjects, blobColor, drawBlobs, newBlobState, drawHud } from "./cpu.js";
import * as ML from "./ml.js";
import { segFrame, cutout } from "./objects.js";
import { PAL_HEX, PAL_NAMES } from "./shaders.js";
import { budgets, lowMem } from "./device.js";
import { LIGHTCOLS } from "./catalog.js";
const LIGHT = new Map(LIGHTCOLS.map(c => [c[0], c[2]]));
const HISTORY = new Set(["slitscan", "tdisp"]); // capas con historial de cuadros a tamaño completo: se reparten un tope común de memoria
const STEP = 30; // unidad de los parámetros "por cuadro": 1/30 de segundo, a cualquier fps
// firma corta (64 bits) para encadenar claves. Antes la clave de una capa llevaba adentro la de la anterior entera y se duplicaba en cada capa
const sig = s => { let a = 0xdeadbeef, b = 0x41c6ce57; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909); return (a >>> 0).toString(36) + "." + (b >>> 0).toString(36); };

const PDEF = {}; for (const t in DEFS) { PDEF[t] = {}; for (const d of DEFS[t].params) if (d.k) PDEF[t][d.k] = d; }
const SINGLE = new Set(["grade", "grain", "dispersion", "vignette", "sharpen", "riso", "xform", "curves", "risosep", "g_key", "g_edges", "g_grad"]);
const seedOf = id => { let h = 7; for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 9973; return h / 97; };
const isVideoish = f => f.isVideo || f.live;
const MAP_BUDGET = 80e6; // bytes de mapas de IA guardados (uno por cuadro, en gris)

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
// ctx (lo pone el Renderer): { kt: tiempo de los keyframes, value(of) → 0..1 o null, map(id) → textura o null, smooth(k, v, sm) }.
// Los controles con mapa quedan en `maps` y se resuelven en el shader; p lleva el valor más alto (para dimensionar historiales).
export function evalParams(L, t, animating, ctx = null, maps = null) {
  const p = { ...L.p };
  if (L.anim) for (const k in L.anim) { const a = L.anim[k], d = PDEF[L.type][k] || (L.type === "isf" ? paramsOf(L).find(x => x.k === k) : null); if (!a || !d || d.t !== "r") continue;
    if (a.src) { if (!ctx) continue; let v = null;
      if (a.src === "map") { const tex = maps && mapKeys(L.type).includes(k) ? ctx.map(a.id) : null; if (tex) { maps[k] = { tex, lo: a.lo, hi: a.hi, g: a.g || 1 }; v = Math.max(a.lo, a.hi); } }
      else if (a.src === "keys") v = keyAt(a, ctx.kt);
      else if (a.src === "val") { v = ctx.value(a.of); if (v != null) { v = ctx.smooth(k, v, a.sm || 0); v = a.lo + (a.hi - a.lo) * curve(v, a.g); } }
      if (v != null) p[k] = clamp(d.step >= 1 ? Math.round(v) : v, d.min, d.max); continue; }
    if (!animating) continue;
    p[k] = clamp(p[k] + wave(a.s, t * a.f + a.p) * a.a * (d.max - d.min) * 0.5, d.min, d.max); }
  return p;
}
const isfAnimated = L => { const sh = parseISF(L.p.code); return sh.ok && (sh.uses.time || sh.uses.persist); };
export const isAnimated = L => L.on && ((L.anim && Object.values(L.anim).some(isTimed)) || L.inp === "fb" || DEFS[L.type].time || (L.type === "pixelsort" && L.p.anim !== "none") || (L.type === "isf" && isfAnimated(L)) || (L.type === "g_grad" && L.p.noise > 0 && L.p.nspeed > 0) || ((L.type === "depthfx" || L.type === "lightfx") && L.p.speed > 0));
function uniformsFor(L, p) {
  const u = {};
  for (const d of DEFS[L.type].params) { if (!d.k || d.t === "x" || d.t === "g" || d.t === "h") continue; const v = p[d.k];
    if (d.t === "c") { const o = d.opts.find(x => x[0] === v) || d.opts[0]; u["u_" + d.k] = o[2] ? hex3(o[2]) : d.opts.indexOf(o); }
    else if (d.t === "k") u["u_" + d.k] = hex3(/^#[0-9a-f]{6}$/i.test(v) ? v : d.def);
    else if (d.t === "s") u["u_" + d.k] = v ? 1 : 0; else u["u_" + d.k] = +v; }
  return u;
}
const levelsFor = (rad, W, H) => clamp(Math.ceil(Math.log2(Math.max(2, (0.004 + rad * 0.07) * Math.min(W, H)) / 1.5)), 1, 8);

// el historial de cuadros de cada capa de tiempo: con varias, se reparten el total
const histBudget = n => { const b = budgets(); return Math.min(b.hist1, b.histAll / Math.max(1, n)); };

export class Renderer {
  constructor(E) {
    this.E = E; this.st = new Map(); this.cache = new Map(); this.maps = new Map(); this.mapBytes = 0; this.frameTex = []; this.base = null;
    this.ov = document.createElement("canvas"); this.img = document.createElement("canvas");
    this.onAsync = () => { }; this.times = {}; this.asyncVer = new Map(); this.allowHeavyPreview = false;
    E.on("restored", () => this.reset());
  }
  reset() { // estado entre cuadros (eco, movimiento, manchas, clones, IA)
    const kill = x => { if (x && x.t && x.fb !== undefined) this.E.destroy(x); };
    for (const s of this.st.values()) this._killState(s, kill);
    this.st.clear(); this.clearCache();
  }
  _killState(s, kill = x => { if (x && x.t && x.fb !== undefined) this.E.destroy(x); }) {
    s.dead = true; // un cálculo de IA que termina después no tiene que escribir en un estado borrado
    for (const k in s) { const v = s[k]; if (!v || typeof v !== "object") continue; if (Array.isArray(v)) { v.flat().forEach(q => q && q.fb !== undefined && kill(q)); continue; } kill(v); if (v.p && v.p.prev && v.p.cur) { kill(v.p.prev); kill(v.p.cur); } if (v.prev && v.cur) { kill(v.prev); kill(v.cur); } }
    if (s.buf instanceof Map) { for (const c of s.buf.values()) try { c.bmp.close(); } catch { } s.buf.clear(); }
  }
  // al borrar o apagar una capa se libera lo que guardaba (historial, estelas, mapas)
  _prune(stack) {
    const on = new Set(), all = new Set(); for (const L of stack) { all.add(L.id); if (L.on) on.add(L.id); }
    for (const [id, s] of this.st) if (!id.startsWith("__") && !on.has(id)) { this._killState(s); this.st.delete(id); }
    for (const [id, c] of this.cache) if (id !== "__base" && !all.has(id)) { this.E.destroy(c.tex); this.cache.delete(id); }
  }
  clearCache() { for (const c of this.cache.values()) this.E.destroy(c.tex); this.cache.clear(); if (this.base) { this.E.destroy(this.base.tex); this.base = null; } }
  _state(id) { let s = this.st.get(id); if (!s) { s = {}; this.st.set(id, s); } return s; }
  // fmt: precisión de las imágenes entre capas ("rgba8" o "rgba16f", de Ajustes)
  _tmp(w, h, fmt = this.fmt || "rgba8") { const t = this.E.tex(w, h, fmt); this.frameTex.push(t); return t; }
  _persist(s, name, w, h) { if (s[name] && (s[name].w !== w || s[name].h !== h)) { this.E.destroy(s[name]); s[name] = null; } if (!s[name]) { s[name] = this.E.tex(w, h); this.E.live.delete(s[name]); } return s[name]; }

  // f: { srcTex, srcW, srcH, view:{cx,cy,sw,sh,angle}, mirror, W, H, stack, t, frame, fps, animating, sync, isVideo, live,
  //      still, srcKey, meta, viewGuide, bypass, post(ctx,W,H)→bool, subframes:[{tex,view}] (mezcla de hyperlapse) }
  async render(f) {
    const E = this.E, { W, H } = f;
    for (const t of this.frameTex) E.release(t); this.frameTex = []; this._prune(f.stack); E.tick && E.tick(); this.memo = null; this.flMemo = null; this.rc = (this.rc || 0) + 1;
    this.nHist = f.stack.filter(L => L.on && HISTORY.has(L.type)).length;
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
    // mkey es la misma cadena de claves pero sin el tamaño de la vista previa: la IA (profundidad y segmentación) no vuelve a correr
    // por cambiar la resolución (zoom, Afinar, autoajuste); el mapa queda con la resolución con la que se calculó
    const guides = new Map(), gkeys = new Map(), outs = new Map(), stack = f.stack, W0 = this.W0 = cur; const baseKey = f.still ? hashStr(sig(JSON.stringify([f.srcKey, f.view, f.mirror]))) : f.frameKey;
    const used = new Set(stack.filter(L => L.on).map(L => L.inp)), wantFb = used.has("fb") && (f.animating || f.isVideo || f.live); let grp = null; let key = sig(vkey), mkey = f.still ? sig(JSON.stringify([f.srcKey, f.view, f.mirror])) : ""; // en video cada cuadro es distinto: no hacen falta
    const fbSt = wantFb ? this._state("__fb") : null, fbTk = fbSt ? this._tick(fbSt, f) : null, fb = fbSt ? this._swap(this._pair(fbSt, "p", W, H, "rgba16f"), fbTk.isNew) : null;
    if (!wantFb && this.st.has("__fb")) { this._killState(this.st.get("__fb")); this.st.delete("__fb"); }
    for (let i = 0; i <= stack.length; i++) {
      const L = stack[i];
      if (grp && (!L || L.grp !== grp.L.id)) { // termina un grupo: su resultado se mezcla como si fuera una sola capa
        const g = grp; grp = null; const [gu, gs] = this._wrapU(g.L, f, guides), plain = g.L.out !== "guide" && g.L.op >= 1 && g.L.blend === "normal" && !gu.uMaskMode;
        outs.set(g.L.id, cur);
        if (g.L.out === "guide") { guides.set(g.L.id, cur); gkeys.set(g.L.id, mkey); cur = g.entry; }
        else if (!plain) { const o = caching ? this._cacheTex(g.L.id, W, H) : this._tmp(W, H); E.pass("over", o, gu, { ...gs, uIn: g.entry, uA: cur }); cur = o; } // con foto quieta es una pasada barata: no hace falta clave
      }
      if (!L) break;
      if (!L.on || !DEFS[L.type]) { if (L.type === "group") while (stack[i + 1] && stack[i + 1].grp === L.id) i++; continue; }
      if (DEFS[L.type].video && !isVideoish(f)) continue;
      const maps = {}, p = evalParams(L, f.t, f.animating, this._ctx(L, f, guides, stack), maps);
      if (L.type === "group") { grp = { L, entry: cur }; this.times[L.id] = 0; (this.macros ||= new Map()).set(L.id, p); if (f.still) { const q = JSON.stringify([L.p, L.op, L.blend, L.out, L.mask, L.anim, L.mask && gkeys.get(L.mask.src) || ""]); key = sig(key + q); mkey = sig(mkey + q); } continue; }
      // de dónde lee
      let src = cur; const inp = L.inp || "prev";
      if (inp === "orig") src = W0; else if (inp === "fb") src = fb && !fb.init ? fb.prev : cur; else if (outs.has(inp)) src = outs.get(inp);
      // varias capas simples seguidas: una sola pasada
      if (!caching && src === cur && FUSABLE.has(L.type)) { const n = this._fuse(stack, i, f, used); if (n > 1) { const t0 = now(), run = stack.slice(i, i + n), o = this._fused(run, cur, guides, f, stack); if (o) { cur = o; const ms = (now() - t0) / n; for (const q of run) { this.times[q.id] = ms; outs.set(q.id, cur); } i += n - 1; continue; } } }
      const prevKey = mkey;
      if (f.still) { const refs = [L.mask && L.mask.src, p.g, p.g2, ...Object.values(L.anim || {}).map(a => a && a.src === "map" ? a.id : "")].filter(x => x && x !== "none" && x !== "luma");
      const rest = [L.type, p, L.anim, inp, L.op, L.blend, L.out, L.mask, refs.map(r => gkeys.get(r) || ""), this.asyncVer.get(L.id) || 0, isAnimated(L) && f.animating ? f.t : 0, L.type === "g_seg" && L.p.target === "pick" ? f.cutRev || 0 : 0];
      const rs = JSON.stringify(rest); key = sig(key + rs); mkey = sig(mkey + rs); }
      f.inKey = src === W0 && inp === "orig" ? baseKey : f.still ? hashStr(prevKey) : f.frameKey;
      this.cfg = { maps, base: src === cur ? null : cur, step: inp === "fb" && fbTk ? fbTk.d * STEP : 1, under: cur };
      const t0 = now();
      let out;
      if (caching) {
        const c = this.cache.get(L.id);
        if (c && c.key === key && c.tex.w === W && c.tex.h === H) out = c.tex;
        else { out = this._cacheTex(L.id, W, H); await this._layer(L, p, src, out, guides, f); this.cache.get(L.id).key = key; }
      } else { out = this._tmp(W, H); await this._layer(L, p, src, out, guides, f); }
      this.times[L.id] = now() - t0;
      outs.set(L.id, out);
      if (L.out === "guide") { guides.set(L.id, out); gkeys.set(L.id, mkey); } else cur = out;
    }
    this._pruneFlows();
    if (fb) E.pass("copy", fb.cur, {}, { uIn: cur });
    // 3) superposición final (marcador del punto seguido)
    if (f.post) {
      const c = this._ovCanvas(W, H), x = c.getContext("2d"); x.clearRect(0, 0, W, H);
      if (f.post(x, W, H)) { const ot = this._tmp(W, H, "rgba8"); E.upload(ot, c); const n = this._tmp(W, H); E.pass("over", n, this._common(f, 0), { uIn: cur, uA: ot }); cur = n; }
    }
    if (f.viewGuide && guides.has(f.viewGuide)) return guides.get(f.viewGuide);
    return cur;
  }
  _cacheTex(id, W, H) { let c = this.cache.get(id); if (c && (c.tex.w !== W || c.tex.h !== H || (c.fmt || "rgba8") !== (this.fmt || "rgba8"))) { this.E.destroy(c.tex); c = null; }
    if (!c) { const tex = this.E.tex(W, H, this.fmt); this.E.live.delete(tex); c = { key: null, tex, fmt: this.fmt || "rgba8" }; this.cache.set(id, c); } return c.tex; }
  _ovCanvas(W, H) { const c = this.ov; if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } return c; }
  _view(src, sw, sh, v, mirror, target) {
    const k = target.w / v.sw;
    this.E.pass("view", target, { uSrcSize: [sw, sh], uCenter: [v.cx, v.cy], uK: k, uAng: v.angle || 0, uMirror: mirror ? 1 : 0, uFill: v.fill === "mirror" ? 1 : v.fill === "blur" ? 2 : 0 }, { uSrc: src });
  }
  _common(f, seed) { return { uHasBase: 0, uU: Math.min(f.W, f.H) / 1080, uT: f.t, uFrame: f.frame || 0, uSeed: seed, uOp: 1, uBlend: 0, uMaskMode: 0 }; }
  // lo que necesitan las señales de una capa
  _ctx(L, f, guides, stack) {
    const st = L.anim && Object.values(L.anim).some(a => a && a.sm) ? this._state(L.id) : null;
    return { kt: f.kt != null ? f.kt : f.t || 0, map: id => guides.get(id) || null,
      smooth: (k, v, sm) => { if (!sm || !st || !(f.animating || f.isVideo)) return v; const m = st.sm ||= {}, q = m[k], t = f.t || 0; if (!q || t < q.t - 1e-4 || t - q.t > 0.6) { m[k] = { v, t, p: v }; return v; }
        if (t > q.t + 1e-4) { q.p = q.v; q.dt = t - q.t; q.t = t; } const w = Math.pow(sm * 0.97, (q.dt || 0) * STEP); q.v = q.p * w + v * (1 - w); return q.v; },
      value: of => { if (!of) return null; if (of === "clip") return f.prog != null ? f.prog : null; const [a, b, c] = of.split(":");
        if (a === "pt") { const q = f.point && f.point(); return q ? q[b] : null; }
        if (a === "mac") { const m = this.macros && this.macros.get(b); return m ? m[c] : null; }
        if (a === "blob") { const s = this.st.get(b); return s && (s.blob || s.objs) && stack.some(x => x.id === b && x.on) ? blobValue(s.blob ? s.blob.list : s.objs, c) : null; }
        if (a === "avg") { const t = guides.get(b); if (!t) return null; const k = "avg" + b; let q = this.memo && this.memo.find(x => x.kind === k); if (!q) { const px = this.E.readScaled(t, 16, 16); let n = 0; for (let j = 0; j < px.length; j += 4) n += px[j]; (this.memo ||= []).push(q = { kind: k, v: n / (px.length / 4) / 255 }); } return q.v; }
        return null; } };
  }
  // cuántas capas desde i se pueden unir: seguidas, del mismo grupo, sin mapas, y que nadie lea su resultado intermedio
  _fuse(stack, i, f, used) {
    let n = 0; const names = [];
    for (let j = i; j < stack.length && n < 6; j++) { const q = stack[j]; if (!q.on && q.type !== "group") break;
      if (!FUSABLE.has(q.type) || q.out === "guide" || q.grp !== stack[i].grp || (q.inp || "prev") !== "prev" || (q.anim && Object.values(q.anim).some(a => a && a.src === "map"))) break; n++; names.push(q.type); if (used.has(q.id)) break; }
    if (n < 2) return n; const name = "fus:" + names.join(","); if (this.E.progs.has(name)) return n;
    // armar el programa cuesta: en la vista previa se espera a que la pila quede quieta un momento
    if (!f.sync) { if (this.fuseName !== name) { this.fuseName = name; this.fuseN = 0; } if (++this.fuseN < 20) return 0; }
    return this.E.ensure(name) ? n : 0;
  }
  _fused(run, cur, guides, f, stack) {
    const u = this._common(f, 0), s = { uIn: cur }, name = "fus:" + run.map(q => q.type).join(","); u.uHasBase = 0;
    run.forEach((L, i) => { const p = evalParams(L, f.t, f.animating, this._ctx(L, f, guides, stack)), [w, ws] = this._wrapU(L, f, guides), un = uniformsFor(L, p);
      for (const k in un) u["u" + i + k.slice(1)] = un[k]; u["u" + i + "S"] = w.uSeed; u["u" + i + "Op"] = w.uOp; u["u" + i + "Bl"] = w.uBlend; u["u" + i + "Mm"] = w.uMaskMode; u["u" + i + "Mk"] = [w.uMaskLo || 0, w.uMaskHi == null ? 1 : w.uMaskHi, w.uMaskSoft || 0, w.uMaskInv || 0]; if (ws.uMaskTex) s["u" + i + "Mt"] = ws.uMaskTex; });
    const o = this._tmp(f.W, f.H); this.E.pass(name, o, u, s); return o;
  }
  // pasada final de un efecto: si tiene controles por mapa, usa la variante que los lee
  _fx(name, out, u, s) {
    const m = (this.cfg && this.cfg.maps) || {}, ks = Object.keys(m).filter(k => mapKeys(name === "flarePoint" ? "" : name).includes(k)).sort(), v = name + "~" + ks.join(",");
    if (!ks.length || !this.E.ensure(v)) return this.E.pass(name, out, u, s);
    const u2 = { ...u }, s2 = { ...s }; for (const k of ks) { delete u2["u_" + k]; u2["uP_" + k] = [m[k].lo, m[k].hi, m[k].g]; s2["uM_" + k] = m[k].tex; } this.E.pass(v, out, u2, s2);
  }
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
    const E = this.E, { W, H } = f, [wu, ws] = this._wrapU(L, f, guides), cfg = this.cfg || {}, u = { ...wu, ...uniformsFor(L, p), uStep: cfg.step || 1, uHasBase: cfg.base ? 1 : 0 }, s = { uIn: cur, ...ws, ...(cfg.base ? { uBase: cfg.base } : {}) }, under = cfg.base || cur;
    if (L.inp === "fb" && L.out !== "guide") u.uOp = Math.pow(L.op, cfg.step || 1); // la persistencia tampoco depende de los fps
    const guide = p.g && guides.get(p.g);
    if (SINGLE.has(L.type)) { this._fx(L.type, out, u, s); return; }
    const st = this._state(L.id);
    switch (L.type) {
      case "halation": { const pyr = E.pyramid(cur, levelsFor(p.rad, W, H), { name: "bright", uniforms: { uThr: p.thr, uKnee: p.knee, uGray: 1, uSat: 1 } }); this.frameTex.push(pyr); this._fx("halation", out, u, { ...s, uA: pyr }); return; }
      case "glow": { const pre = p.mode === "glow" ? { name: "bright", uniforms: { uThr: p.thr, uKnee: p.knee, uGray: 0, uSat: 1 } } : null;
        const pyr = E.pyramid(cur, levelsFor(p.rad, W, H) + (p.mode === "fog" ? 2 : 0), pre); this.frameTex.push(pyr); this._fx("glow", out, u, { ...s, uA: pyr }); return; }
      case "blur": {
        if (p.mode === "gauss") { const pyr = E.pyramid(cur, levelsFor(p.rad * 0.6, W, H)); this.frameTex.push(pyr); E.pass("blur", out, u, { ...s, uA: pyr }); return; }
        const tmp = this._tmp(W, H); E.pass("blurdir", tmp, { uMode: p.mode === "motion" ? 1 : 2, uLen: p.rad * 0.12, uAng: p.ang * Math.PI / 180, uC: [p.x, p.y] }, { uIn: cur });
        E.pass("blur", out, u, { ...s, uA: tmp }); return; }
      case "flare": {
        if (p.src === "point") { this._fx("flarePoint", out, u, s); return; }
        const b1 = this._tmp(W, H); E.pass("bright", b1, { uThr: p.thr, uKnee: 0.08, uGray: 0, uSat: 1 }, { uIn: cur });
        const q2 = this._tmp(W >> 1, H >> 1, "rgba16f"); E.pass("down", q2, { uHalf: [0.5 / W, 0.5 / H] }, { uIn: b1 });
        const q4 = this._tmp(W >> 2, H >> 2, "rgba16f"); E.pass("down", q4, { uHalf: [0.5 / q2.w, 0.5 / q2.h] }, { uIn: q2 });
        const g = this._tmp(q4.w, q4.h, "rgba16f"); E.pass("ghosts", g, { uGhosts: p.ghosts, uSpacing: p.spacing, uHalo: p.halo, uHaloR: p.haloR, uChroma: p.chroma }, { uIn: q4 });
        const gb = E.pyramid(g, 2); this.frameTex.push(gb);
        let sk = q4; for (const k of [1, 3, 9, 27]) { const n = this._tmp(q4.w, q4.h, "rgba16f"); E.pass("streak", n, { uStep: k * (0.3 + p.slen * 1.4) }, { uIn: sk }); sk = n; }
        this._fx("flare", out, u, { ...s, uA: gb, uB: sk }); return; }
      case "echo": {
        if (!f.animating) { this._fx("echo", out, { ...u, uHasA: 0 }, s); return; }
        const tk = this._tick(st, f), e = this._pair(st, "echo", W, H, "rgba8"); this._swap(e, tk.isNew);
        this._fx("echo", out, { ...u, uHasA: e.init ? 0 : 1, uStep: tk.d * STEP }, { ...s, uA: e.prev });
        E.pass("copy", e.cur, {}, { uIn: out });
        return; }
      case "g_motion": {
        // pares que se alternan: volver a dibujar el mismo cuadro (video en pausa, mover un control) no borra el movimiento
        const live = f.animating || f.isVideo, tk = this._tick(st, f), im = live ? this._pair(st, "img", W, H, "rgba8") : null, ac = live ? this._pair(st, "acc", W, H, "rgba8") : null;
        if (live) { this._swap(im, tk.isNew); this._swap(ac, tk.isNew); } const hasPrev = live && !im.init;
        const tmp = this._tmp(W, H); E.pass("g_motion", tmp, { ...u, uHasA: hasPrev ? 1 : 0, uStep: tk.d * STEP }, { uIn: cur, uA: hasPrev ? im.prev : cur, uB: hasPrev ? ac.prev : cur });
        if (p.blur > 0) { const pyr = E.pyramid(tmp, Math.max(1, Math.round(p.blur * 4))); this.frameTex.push(pyr); E.pass("blur", out, { ...this._common(f, 0) }, { uIn: tmp, uA: pyr }); }
        else E.pass("copy", out, {}, { uIn: tmp });
        if (live) { E.pass("copy", im.cur, {}, { uIn: cur }); E.pass("copy", ac.cur, {}, { uIn: tmp }); }
        return; }
      case "g_flow": case "mblur": { const fl = f.animating || f.isVideo || f.live ? this._flow(cur, cur === this.W0 ? "orig" : L.id, f) : null; this._fx(L.type, out, { ...u, uHasF: fl && !fl.cut ? 1 : 0, uStep: fl ? fl.k : 1 }, { ...s, uFlow: fl && fl.tex }); return; }
      case "datamosh": {
        const fl = f.animating ? this._flow(cur, cur === this.W0 ? "orig" : L.id, f) : null; if (!fl) { E.pass("copy", out, {}, { uIn: under }); return; }
        const m = this._pair(st, "mosh", W, H, "rgba8"), tk = this._tick(st, f); this._swap(m, tk.isNew); const T = p.reset > 0 ? Math.floor((f.t || 0) / p.reset) : 0, rs = st.rs != null && T !== st.rs; if (tk.isNew) { st.rsNow = rs; st.rs = T; }
        E.pass("mosh", m.cur, { uFrame: f.frame || 0, uHasF: fl.cut ? 0 : 1, uFirst: m.init ? 1 : 0, uAmt: p.amt, uBlock: Math.max(2, Math.round(p.block * Math.max(0.35, Math.min(W, H) / 1080))), uFresh: 1 - Math.exp(-tk.d / Math.max(0.05, p.hold)), uReset: st.rsNow ? 1 : 0 }, { uIn: cur, uB: m.prev, uFlow: fl.tex });
        this._fx("datamosh", out, u, { ...s, uA: m.cur }); return; }
      case "g_light": E.pass("g_light", out, { ...u, uHasGuide: guide ? 1 : 0 }, { ...s, uGuide: guide || cur }); return;
      case "g_depth": return this._depth(L, p, cur, out, f, st, u);
      case "g_seg": return this._seg(L, p, cur, out, f, st, u);
      case "pixelsort": {
        if (p.eng === "gpu" || (p.eng !== "cpu" && autoGpu(E))) { const ft = this._tmp(W, H); if (gpuSort(E, cur, guide, ft, p, f.t, (w, h, fmt) => this._tmp(w, h, fmt))) { E.pass("over", out, u, { ...s, uA: ft }); return; } }
        const k = +p.res || 1, w = Math.max(8, Math.round(W * k)), h = Math.max(8, Math.round(H * k));
        const img = E.readScaled(cur, w, h), gd = guide ? E.readScaled(guide, w, h) : null;
        const res = pixelSort(img, w, h, p, gd, f.t);
        const ft = this._tmp(w, h, "rgba8"); E.upload(ft, res, w, h); E.pass("over", out, u, { ...s, uA: ft }); return; }
      case "blobs": {
        if (st.lastT != null && (f.t || 0) < st.lastT - 1e-4) st.blob = null; // el video volvió a empezar
        st.blob ||= newBlobState(); const kb = this._tick(st, f).d * STEP;
        if (p.src === "objs") { // las personas y objetos de la IA, con su identidad
          const g = p.g && f.stack.find(x => x.id === p.g && x.on && x.type === "g_seg"), os = g && this.st.get(g.id), bw = Math.round(p.res), bh = Math.max(4, Math.round(bw * H / W));
          blobsFromObjects(st.blob, p, (os && os.objs) || [], guide ? E.readScaled(guide, bw, bh) : null, bw, bh, f.frameKey, kb);
          this._drawBlobs(st, p, cur, out, f, u, s, under); return; }
        const srcT = p.src === "guide" ? (guide || cur) : cur, bw = Math.round(p.res), bh = Math.max(4, Math.round(bw * H / W));
        detectBlobs(st.blob, p.src === "guide" ? { ...p, src: "guide" } : p, E.readScaled(srcT, bw, bh), bw, bh, f.frameKey, kb);
        this._drawBlobs(st, p, cur, out, f, u, s, under); return; }
      case "dither": { const u2 = { ...u }, s2 = { ...s }, m = p.mode;
        if (p.colmode === "pal") { const pal = paletteOf(p), k = JSON.stringify(pal); u2.uPalN = pal.length; if (st.palK !== k) { const d = new Uint8Array(32).fill(255); pal.forEach((c, i) => { for (let j = 0; j < 3; j++) d[i * 4 + j] = c[j] * 255; }); if (!st.pal) { st.pal = E.tex(8, 1); E.live.delete(st.pal); } E.upload(st.pal, d, 8, 1); st.palK = k; } s2.uPal = st.pal; }
        if (m === "ascii") { if (st.glyK !== p.ramp) { const g = glyphs(p.ramp); if (!st.gly) { st.gly = E.tex(g.c.width, g.c.height); E.live.delete(st.gly); } E.upload(st.gly, g.c); st.glyK = p.ramp; st.glyN = g.n; } u2.uGly = st.glyN; s2.uG = st.gly; }
        if (m === "fs" || m === "atk") { const c = Math.max(lowMem() ? 2 : 1, p.px * Math.max(u.uU, 0.5)), w = Math.max(8, Math.round(W / c)), h = Math.max(8, Math.round(H / c)), px = E.readScaled(cur, w, h);
          if (p.inv && p.colmode !== "ink") for (let i = 0; i < px.length; i++) if (i % 4 !== 3) px[i] = 255 - px[i];
          let q; if (p.colmode === "orig") { q = new Uint8Array(w * h * 4); for (let k = 0; k < 3; k++) { const one = new Uint8Array(px.length); for (let i = 0; i < px.length; i += 4) one[i] = one[i + 1] = one[i + 2] = px[i + k]; const r = diffuse(one, w, h, m, null, p.levels, p.bias); for (let i = 0; i < px.length; i += 4) { q[i + k] = r[i]; q[i + 3] = 255; } } if (p.inv) for (let i = 0; i < q.length; i++) if (i % 4 !== 3) q[i] = 255 - q[i]; } else q = diffuse(px, w, h, m, p.colmode === "pal" ? paletteOf(p) : null, p.levels, p.bias);
          const t = this._tmp(w, h, "rgba8"); E.upload(t, q, w, h); const big = this._tmp(W, H, "rgba8"); E.pass("blocks", big, {}, { uIn: t }); u2.uDiff = 1; s2.uD = big; } else u2.uDiff = 0;
        this._fx("dither", out, u2, s2); return; }
      case "glitch": this._fx("glitch", out, { ...u, uHasGuide: guide ? 1 : 0 }, { ...s, uGuide: guide }); return;
      case "displace": case "fieldsort": { const fl = (p.mode === "flow" || p.field === "flow") && (f.animating || f.isVideo || f.live) ? this._flow(cur, cur === this.W0 ? "orig" : L.id, f) : null;
        this._fx(L.type, out, { ...u, uHasGuide: guide ? 1 : 0, uHasF: fl && !fl.cut ? 1 : 0 }, { ...s, uGuide: guide || cur, uFlow: fl && fl.tex }); return; }
      case "lut": { if (p.lut && st.lutK !== p.lut) { const px = lutPixels(p.lut); if (px) { if (!st.lut) { st.lut = E.tex(LUTN * LUTN, LUTN); E.live.delete(st.lut); } E.upload(st.lut, px, LUTN * LUTN, LUTN); } st.lutK = p.lut; }
        this._fx("lut", out, { ...u, uHasL: p.lut && st.lut ? 1 : 0 }, { ...s, uA: st.lut }); return; }
      case "particles": return this._particles(L, p, cur, out, f, st, u, s, guide);
      case "hud": {
        const c = this._ovCanvas(W, H), x = c.getContext("2d"); x.clearRect(0, 0, W, H);
        drawHud(x, W, H, p, f.meta, f.tSrc != null ? f.tSrc : f.t, f.frame || 0, f.fps || 30, isVideoish(f));
        const ot = this._tmp(W, H, "rgba8"); E.upload(ot, c); E.pass("over", out, u, { ...s, uA: ot }); return; }
      case "clones": return this._clones(L, p, cur, out, f, st, u, s);
      case "slitscan": case "tdisp": {
        const tk = this._tick(st, f), r = this._ring(st, "ring", W, H, p.dur, f.fps || 30, histBudget(this.nHist));
        this._fx(L.type, out, { ...u, ...this._ringU(r, tk.t), uHasGuide: guide ? 1 : 0 }, { ...s, uRing: r, uGuide: guide || cur });
        if (tk.isNew) this._push(r, cur, tk.t); return; }
      case "isf": return this._isf(L, p, cur, out, f, st, u, s, guide, p.g2 && guides.get(p.g2));
      case "onlymove": return this._onlymove(L, p, cur, out, f, st, u, s);
      case "trails": return this._trails(L, p, cur, out, f, st, u, s);
      case "depthfx": {
        if (!guide) { E.pass("copy", out, {}, { uIn: under }); return; }
        let A = cur; if (p.fx === "focus") { A = E.tex(W, H, "rgba8", true); this.frameTex.push(A); E.pass("copy", A, {}, { uIn: cur }); E.mips(A); }
        this._fx("depthfx", out, u, { ...s, uGuide: guide, uA: A, uPalT: this._pal() }); return; }
      case "lightfx": { const g2 = p.g2 && guides.get(p.g2);
        this._fx("lightfx", out, { ...u, uHasD: guide ? 1 : 0, uHasS: g2 ? 1 : 0 }, { ...s, uGuide: guide || cur, uSeg: g2 || cur }); return; }
    }
    E.pass("copy", out, {}, { uIn: under });
  }
  // ---------- efectos de tiempo: reloj, historial y estados acumulados ----------
  // un cuadro es "nuevo" si el tiempo avanzó; si salta para atrás o mucho para adelante, se empieza de cero
  _tick(st, f) {
    const t = f.t || 0, fps = f.fps || 30;
    if (st.lastT != null && (t < st.lastT - 1e-4 || t - st.lastT > 0.6)) { st.lastT = null; for (const k in st) { const v = st[k]; if (v && v.arr) v.n = 0; if (v && v.prev && v.cur) v.fresh = true; } }
    const isNew = st.lastT == null || t > st.lastT + 1e-4, dt = st.lastT == null ? 1 / fps : Math.min(0.6, t - st.lastT);
    if (isNew) { st.dt = dt; st.lastT = t; } return { t, isNew, d: st.dt || 1 / fps };
  }
  // historial circular: guarda un cuadro cada dt; si lo pedido no entra en memoria, baja la resolución
  _ring(st, key, W, H, dur, fps, budget) {
    const need = Math.ceil(dur * fps) + 2, N = [8, 16, 24, 32, 48, 64, 96, 128].find(n => n >= need) || 128, dt = Math.max(1 / fps, dur / (N - 2));
    const q = Math.min(1, Math.sqrt(budget / (4 * N * W * H))), w0 = Math.max(8, Math.round(W * q)), h0 = Math.max(8, Math.round(H * q)); let r = st[key];
    if (!r || r.N !== N || r.w0 !== w0 || r.h0 !== h0) { if (r) this.E.destroy(r); r = null; let w = w0, h = h0;
      for (let i = 0; i < 4 && !r; i++) { r = this.E.ring(w, h, N); w = Math.max(8, w >> 1); h = Math.max(8, h >> 1); }
      if (!r) throw new Error("No hay memoria gráfica para el historial del efecto de tiempo.");
      Object.assign(r, { w0, h0, n: 0, head: 0, last: 0 }); st[key] = r; }
    if (Math.abs((r.dt || 0) - dt) > 1e-6) { r.dt = dt; r.n = 0; } return r;
  }
  _push(r, src, t) {
    if (r.n && t < r.last + r.dt * 0.98) return; r.head = r.n ? (r.head + 1) % r.N : 0; r.layer = r.head;
    this.E.pass("copy", r, {}, { uIn: src }); r.n = Math.min(r.N, r.n + 1); r.last = r.n > 1 && t - r.last < r.dt * 1.5 ? r.last + r.dt : t;
  }
  _ringU(r, t) { return { uN: r.N, uHead: r.head, uCnt: r.n, uDt: r.dt, uAge: Math.max(0, t - r.last) }; }
  // par de texturas que se alternan (estado anterior y actual)
  _pair(st, key, W, H, fmt) {
    let s = st[key]; if (s && (s.prev.w !== W || s.prev.h !== H)) { this.E.destroy(s.prev); this.E.destroy(s.cur); s = null; }
    if (!s) { const a = this.E.tex(W, H, fmt), b = this.E.tex(W, H, fmt); this.E.live.delete(a); this.E.live.delete(b); s = st[key] = { prev: a, cur: b, fresh: true }; } return s;
  }
  // en un cuadro nuevo lo actual pasa a ser lo anterior; s.init: todavía no hay anterior
  _swap(s, isNew) { if (s.fresh) s.init = true; else if (isNew) { const a = s.prev; s.prev = s.cur; s.cur = a; s.init = false; } s.fresh = false; return s; }
  // avanza un estado acumulado: en un cuadro nuevo lo que era actual pasa a ser el anterior
  _step(s, isNew, name, u, samp) {
    this._swap(s, isNew); this.E.pass(name, s.cur, { ...u, uFirst: s.init ? 1 : 0 }, { ...samp, uB: s.prev }); return s.cur;
  }
  // shader ISF: cada pasada con su destino (los PERSISTENT duran entre cuadros, en dos texturas que se alternan);
  // las imágenes entran invertidas (ISF tiene el origen abajo) y el resultado se vuelve a invertir antes de mezclar
  _isf(L, p, cur, out, f, st, u, s, g1, g2) {
    const E = this.E, W = out.w, H = out.h, sh = parseISF(p.code);
    const fail = msg => { st.isfErr = msg; E.pass("copy", out, {}, { uIn: (this.cfg && this.cfg.base) || cur }); };
    if (!sh.ok) return fail(sh.err);
    const prog = "isf:" + sh.id;
    if (st.isfProg !== prog) { try { E.define(prog, isfSource(sh)); st.isfProg = prog; st.isfErr = null; } catch (e) { st.isfProg = null; return fail(String(e.message || e).replace(/ERROR: 0:/g, "línea ").trim()); } }
    const flip = t => { const d = this._tmp(t.w, t.h); E.pass("flipy", d, {}, { uIn: t }); return d; };
    const samp = {}, base = flip(cur); samp.inputImage = base;
    for (const im of sh.images) { const g = im.slot === "g" ? g1 : im.slot === "g2" ? g2 : null; samp[im.NAME] = g ? flip(g) : base; }
    const vars = {}; for (const i of sh.inputs) if (i.TYPE === "float" || i.TYPE === "long") vars[i.NAME] = +p["i_" + i.NAME] || 0;
    const uni = { ...isfUniforms(sh, p, W, H), TIME: f.t || 0, TIMEDELTA: 1 / (f.fps || 30), _isf_frame: f.frame || 0, DATE: dateVec() };
    const keep = !!(f.animating || f.isVideo || f.live), written = {};
    let final = null;
    sh.passes.forEach((ps, i) => {
      const last = i === sh.passes.length - 1, w = passSize(ps.WIDTH, W, H, vars, W), h = passSize(ps.HEIGHT, W, H, vars, H), fmt = ps.FLOAT ? "rgba16f" : "rgba8";
      let tgt;
      if (ps.TARGET && ps.PERSISTENT) {
        const a = "isf_" + ps.TARGET + "_a", b = "isf_" + ps.TARGET + "_b";
        for (const k of [a, b]) if (st[k] && (st[k].w !== w || st[k].h !== h || st[k].fmt !== (fmt === "rgba16f" && E.floatRT ? fmt : "rgba8"))) { E.destroy(st[k]); st[k] = null; }
        for (const k of [a, b]) if (!st[k]) { st[k] = E.tex(w, h, fmt); E.live.delete(st[k]); E.pass("solid", st[k], { uC: [0, 0, 0, 0] }); }
        samp[ps.TARGET] = st[a]; tgt = st[b];
        written[ps.TARGET] = () => { if (keep) { const t = st[a]; st[a] = st[b]; st[b] = t; } };
      } else if (ps.TARGET) tgt = this._tmp(w, h, fmt);
      else tgt = this._tmp(W, H);
      E.pass(prog, tgt, { ...uni, RENDERSIZE: [tgt.w, tgt.h], _isf_pass: i }, samp);
      if (ps.TARGET) samp[ps.TARGET] = tgt;
      if (last) final = tgt;
    });
    for (const k in written) written[k]();
    const res = this._tmp(W, H); E.pass("flipy", res, {}, { uIn: final });
    E.pass("over", out, u, { ...s, uA: res });
  }
  layerError(id) { const st = this.st.get(id); return st && st.isfErr || null; }
  _onlymove(L, p, cur, out, f, st, u, s) {
    const E = this.E, { W, H } = f, tk = this._tick(st, f), q = Math.min(1, 480 / Math.max(W, H)), lw = Math.max(8, Math.round(W * q)), lh = Math.max(8, Math.round(H * q));
    const useBg = p.ref !== "ago", span = p.hole && !useBg ? Math.max(2.5, p.cmp * 3) : p.cmp, wantBg = useBg || p.bg === "still";
    const low = this._tmp(lw, lh); E.pass("copy", low, {}, { uIn: cur });
    const r = this._ring(st, "low", lw, lh, span, f.fps || 30, 60e6), bg = wantBg ? this._pair(st, "bg", W, H, "rgba8") : null;
    const ref = !bg || bg.fresh ? cur : tk.isNew ? bg.cur : bg.init ? cur : bg.prev; // el fondo tal como estaba antes de este cuadro
    const d1 = this._tmp(lw, lh), d2 = this._tmp(lw, lh);
    E.pass("mdiff", d1, { ...this._ringU(r, tk.t), uUseBg: useBg ? 1 : 0, uCmp: p.cmp, uSpan: span, uHole: p.hole ? 1 : 0, uThr: p.thr, uSoft: p.soft, uClean: p.clean }, { uIn: low, uB: ref, uRing: r });
    E.pass("mgrow", d2, { uGrow: p.grow, uClean: p.clean }, { uIn: d1 });
    if (bg) this._step(bg, tk.isNew, "mbg", { uK: p.ref === "first" ? 0 : 1 - Math.exp(-tk.d / Math.max(0.2, p.ref === "bg" ? p.cmp * 4 : 4)) }, { uIn: cur, uC: d2 });
    if (tk.isNew) this._push(r, low, tk.t);
    const A = this._step(this._pair(st, "acc", W, H, "rgba16f"), tk.isNew, "macc", { uFade: p.inf ? 0 : tk.d / Math.max(0.02, p.fade), uMix: ["normal", "light", "dark"].indexOf(p.mix) }, { uIn: cur, uC: d2 });
    E.pass("onlymove", out, { ...u, uView: ["accum", "mask", "now"].indexOf(p.view), uBgMode: ["black", "white", "video", "still"].indexOf(p.bg), uCol: u.u_col }, { ...s, uMot: A, uB: bg ? bg.cur : cur });
  }
  _trails(L, p, cur, out, f, st, u, s) {
    const E = this.E, { W, H } = f, tk = this._tick(st, f), mode = Math.max(0, ["move", "long", "light", "max", "min"].indexOf(p.mode)); let mk = null;
    if (mode === 0) { // qué se mueve: diferencia con el cuadro anterior, a baja resolución
      const q = Math.min(1, 480 / Math.max(W, H)), lw = Math.max(8, Math.round(W * q)), lh = Math.max(8, Math.round(H * q)), low = this._tmp(lw, lh); E.pass("copy", low, {}, { uIn: cur });
      const prev = st.low && st.low.w === lw && st.low.h === lh ? st.low : low, d1 = this._tmp(lw, lh); mk = this._tmp(lw, lh);
      E.pass("mdiff", d1, { uUseBg: 1, uCmp: 0, uSpan: 0, uHole: 0, uThr: 0.08, uSoft: 0.08, uClean: 1 }, { uIn: low, uB: prev });
      E.pass("mgrow", mk, { uGrow: 0, uClean: 1 }, { uIn: d1 });
      if (tk.isNew) E.pass("copy", this._persist(st, "low", lw, lh), {}, { uIn: low }); }
    const tr = this._pair(st, "tr", W, H, "rgba16f"); if (tr.mode !== mode) { tr.mode = mode; tr.fresh = true; } if (tr.fresh) tr.n = 1; else if (tk.isNew) tr.n++;
    const dec = p.inf ? (mode === 1 ? (tr.n - 1) / tr.n : 1) : Math.exp(-tk.d / Math.max(0.02, p.dur * (mode === 1 ? 0.5 : 0.4))); // infinita = promedio de todo lo visto
    const T = this._step(tr, tk.isNew, "trail", { uMode: mode, uThr: p.thr, uFade: p.inf ? 0 : tk.d / Math.max(0.05, p.dur), uDec: dec, uHue: (p.hue || 0) / 360 * tk.d }, { uIn: cur, uC: mk || cur });
    E.pass("trails", out, { ...u, uMode: mode, uAmt: p.amt, uGain: p.gain }, { ...s, uB: T, uC: mk || cur });
  }
  _pal() {
    if (this.palT) return this.palT; const d = new Uint8Array(32 * 6 * 4).fill(255);
    PAL_NAMES.forEach((n, r) => { const h = PAL_HEX[n]; for (let i = 0; i < 32; i++) for (let c = 0; c < 3; c++) d[(r * 32 + i) * 4 + c] = parseInt(h.substr((i * 3 + c) * 2, 2), 16); });
    this.palT = this.E.tex(32, 6); this.E.live.delete(this.palT); this.E.upload(this.palT, d, 32, 6); return this.palT;
  }
  // manchas: los rellenos van en la GPU, uno por caja; el lienzo 2D queda solo para líneas y textos
  _drawBlobs(st, p, cur, out, f, u, s, under) {
    const E = this.E, { W, H } = f, B = st.blob, live = B.list.filter(b => !b.lost), KIND = { invert: 1, pixel: 2, tint: 3, blur: 4, glitch: 5, zoom: 6, spot: 7, dither: 8, mirror: 9, edges: 10 }, kind = KIND[p.fill] || 0; let base = cur, mt = null;
    if (B.mask && (kind || p.view === "only")) { const [bw, bh] = B.dims, px = new Uint8Array(bw * bh * 4), ix = new Map(live.map((b, i) => [b.id, i])); for (let i = 0; i < bw * bh; i++) { const k = ix.get(B.lab[i]); if (k !== undefined) { px[i * 4] = 255; px[i * 4 + 1] = k; } } mt = this._tmp(bw, bh, "rgba8"); E.upload(mt, px, bw, bh); }
    if (p.view === "only") { const m = this._tmp(W, H); E.pass("maskonly", m, {}, { uIn: mt }); E.pass("over", out, u, { ...s, uA: m }); return; }
    if (kind && live.length) { const o = this._tmp(W, H), cm = this._common(f, 0), D = p.fill === "spot"; E.pass(D ? "dim" : "copy", o, { uK: 1 - (0.45 + p.famt * 0.5) }, { uIn: cur }); let bl = null; if (kind === 4) { bl = E.pyramid(cur, 2 + Math.round(p.famt * 4)); this.frameTex.push(bl); }
      live.forEach((b, i) => { const pad = p.fshape === "mask" ? 2 : 0, x0 = Math.max(0, Math.floor(b.x * W) - pad), y0 = Math.max(0, Math.floor(b.y * H) - pad), w = Math.min(W - x0, Math.ceil(b.w * W) + pad * 2), h = Math.min(H - y0, Math.ceil(b.h * H) + pad * 2); if (w < 1 || h < 1) return;
        E.passIn([x0, y0, w, h], "blobfill", o, { ...cm, uKind: D ? 0 : kind, uAmtB: p.famt, uId: i, uUseM: p.fshape === "mask" && mt ? 1 : 0, uBox: [b.x, b.y, b.w, b.h], uCol: hex3(blobColor(p, b.id)) }, { uIn: cur, uA: bl, uM: mt }); }); base = o; }
    const c = this._ovCanvas(W, H), x = c.getContext("2d"); x.clearRect(0, 0, W, H); drawBlobs(B, x, W, H, { ...p, fill: "none" }, f.frame || 0, null);
    const ot = this._tmp(W, H, "rgba8"); E.upload(ot, c);
    if (base === cur) { E.pass("over", out, u, { ...s, uA: ot }); return; }
    const all = this._tmp(W, H); E.pass("over", all, this._common(f, 0), { uIn: base, uA: ot }); E.pass("over", out, u, { ...s, uA: all });
  }
  _particles(L, p, cur, out, f, st, u, s, guide) {
    const E = this.E, { W, H } = f, max = { "4k": 64, "16k": 128, "65k": 256 }[p.count] || 128, n = f.sync ? max : Math.min(max, lowMem() ? 64 : 128); // en vista previa de teléfonos con poca memoria, menos
    if (!E.f32RT) { E.pass("copy", out, {}, { uIn: (this.cfg && this.cfg.base) || cur }); return; } // hace falta precisión para guardar posiciones
    const tk = this._tick(st, f), P = this._pair(st, "part" + n, n, n, "rgba32f"), fl = f.animating ? this._flow(cur, cur === this.W0 ? "orig" : L.id, f) : null, a = p.ang * Math.PI / 180, asp = W / H, steps = tk.isNew ? (P.fresh ? 1 : 1) : 0;
    this._swap(P, tk.isNew); const lp = p.count === "4k" ? 1 : p.count === "16k" ? 0.75 : 0.55, src = p.src === "guide" && guide ? guide : cur;
    E.pass("p_step", P.cur, { uFrame: f.frame || 0, uT: f.t, uSeed: seedOf(L.id), uFirst: P.init ? 1 : 0, uHasF: fl && !fl.cut ? 1 : 0, uDt: tk.d, uLife: p.life, uCarry: p.carry, uTurb: p.turb, uScale: p.scale, uSrcM: ["move", "bright", "edges", "guide", "all"].indexOf(p.src), uWind: [Math.cos(a) * p.force * 0.6 / asp, Math.sin(a) * p.force * 0.6] }, { uB: P.prev, uS: src, uFlow: fl && fl.tex });
    const q = this._pair(st, "draw", W, H, "rgba16f"); this._swap(q, tk.isNew); E.pass("p_fade", q.cur, { uK: q.init || !p.trail ? 0 : Math.pow(p.trail, tk.d * STEP) }, { uB: q.prev });
    const add = p.pblend !== "over", col = LIGHT.get(p.col); E.points("part", q.cur, n * n, { uSize: p.size * Math.max(u.uU, 0.3) * 2 * lp, uMode: p.col === "img" ? 0 : p.col === "age" ? 1 : 2, uCol: col ? hex3(col) : [1, 1, 1], uShape: ["dot", "sq", "ring", "star"].indexOf(p.shape), uAdd: add ? 1 : 0 }, { uP: P.cur, uC: cur }, add ? "add" : "over");
    E.pass("partmix", out, { ...u, uBr: add ? p.bright * (p.trail ? 0.75 : 1) : 1 }, { ...s, uA: q.cur });
  }
  _toCanvas(t) { const c = this.img; if (c.width !== t.w || c.height !== t.h) { c.width = t.w; c.height = t.h; }
    const px = this.E.read(t); c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.length), t.w, t.h), 0, 0); return c; }

  // ---------- IA: profundidad ----------
  async _depth(L, p, cur, out, f, st, u) {
    const E = this.E, key = p.model === "fast" ? "depthFast" : "depth", res = +p.mres || 266;
    await this._aiMap(L, p, cur, f, st, "d|" + key + "|" + res, () => ML.model(key).ms || 0, async () => {
      const [mw, mh] = ML.depthInputSize(key, f.W, f.H, res), rgba = E.readScaled(cur, mw, mh), r = await this._once("d|" + key + "|" + mw + "|" + mh, cur, () => ML.depthRaw(key, rgba, mw, mh));
      let lo = r.lo, hi = r.hi; if (isVideoish(f) && st.lo != null && !st.stale) { lo = st.lo + (lo - st.lo) * 0.3; hi = st.hi + (hi - st.hi) * 0.3; } st.lo = lo; st.hi = hi;
      const n = r.w * r.h, k = 255 / Math.max(1e-6, hi - lo), px = new Uint8Array(n * 4); for (let i = 0, j = 0; i < n; i++, j += 4) { const x = (r.data[i] - lo) * k; px[j] = px[j + 1] = px[j + 2] = x < 0 ? 0 : x > 255 ? 255 : x; px[j + 3] = 255; }
      return { px, w: r.w, h: r.h, xf: [1, 1, 0, 0] }; });
    if (!st.map) return this._neutral(out);
    const tmp = p.smooth > 0 ? this._tmp(f.W, f.H) : out; this._drawMap(st, p, 0, cur, tmp, f, u);
    if (p.smooth > 0) { const pyr = E.pyramid(tmp, Math.max(1, Math.round(p.smooth * 5))); this.frameTex.push(pyr); E.pass("blur", out, this._common(f, 0), { uIn: tmp, uA: pyr }); }
  }
  // recorte elegido a mano (tocando la imagen): la máscara está sobre el cuadro original y se encuadra igual que la imagen
  _pick(L, p, cur, out, f, st, u) {
    const E = this.E, m = f.cutMask ? f.cutMask(f.mapT || 0) : null;
    if (!m) { E.pass("solid", out, { uC: [0, 0, 0, 1] }); return; } // nada elegido en este momento
    if (st.pickId !== m.id) {
      const n = m.w * m.h, px = new Uint8Array(n * 4); for (let i = 0, j = 0; i < n; i++, j += 4) { px[j] = px[j + 1] = px[j + 2] = m.a[i]; px[j + 3] = 255; }
      if (!st.pick || st.pick.w !== m.w || st.pick.h !== m.h) { if (st.pick) E.destroy(st.pick); st.pick = E.tex(m.w, m.h); E.live.delete(st.pick); }
      E.upload(st.pick, px, m.w, m.h); st.pickId = m.id;
    }
    const framed = this._tmp(f.W, f.H); this._view(st.pick, f.srcW, f.srcH, f.view, f.mirror, framed);
    E.pass("g_map", out, { ...u, uMode: 1, uXf: [1, 1, 0, 0], uOp: 1, uBlend: 0, uMaskMode: 0 }, { uIn: cur, uA: framed });
  }

  // ---------- caché de mapas de la IA ----------
  // La clave es el cuadro de origen (archivo, tiempo, encuadre) y no las capas de arriba: mover la capa, cambiar otros efectos,
  // volver a pasar por un cuadro o exportar no vuelve a correr la IA. En la cámara en vivo no se guarda (no se repite nada).
  _mapKey(L, p, f, kind) {
    if (p.cache === false || f.live || f.mapSrc == null) return null;
    const v = f.view, r = x => Math.round(x * 1000);
    return kind + "|" + f.mapSrc + "|" + Math.round((f.mapT || 0) * 60) + "|" + (f.subframes ? f.subframes.length : 0) + "|" +
      [r(v.cx / f.srcW), r(v.cy / f.srcH), r(v.sw / f.srcW), r((v.sh || 0) / f.srcH), r(v.angle || 0), v.fill || "", f.mirror ? 1 : 0, r(f.W / f.H)].join(",");
  }
  _toCache(ck, px, w, h, xf, ch = 1, objs = null) {
    const n = w * h, g = new Uint8Array(n * ch); for (let i = 0; i < n; i++) { g[i * ch] = px[i * 4]; if (ch > 1) g[i * ch + 1] = px[i * 4 + 1]; }
    const old = this.maps.get(ck); if (old) { this.mapBytes -= old.g.length; this.maps.delete(ck); }
    this.maps.set(ck, { g, w, h, xf, ch, objs: objs && objs.map(o => ({ ...o, d: null, sig: null })) }); this.mapBytes += g.length;
    for (const [k, c] of this.maps) { if (this.mapBytes <= MAP_BUDGET) break; this.maps.delete(k); this.mapBytes -= c.g.length; } // descarta los más viejos
  }
  // cuántos mapas hay guardados de un tipo ("d" profundidad, "s" segmentación) y borrarlos
  mapCount(kind) { let n = 0; for (const k of this.maps.keys()) if (k[0] === kind) n++; return n; }
  clearMaps(kind) { for (const [k, c] of [...this.maps]) if (!kind || k[0] === kind) { this.maps.delete(k); this.mapBytes -= c.g.length; } for (const st of this.st.values()) st.ck = null; }

  // una sola corrida de cada modelo por cuadro e imagen de entrada, aunque la pidan varias capas
  _once(kind, cur, run) {
    const m = this.memo ||= []; const hit = m.find(x => x.kind === kind && x.cur === cur); if (hit) return hit.job;
    const job = run(); m.push({ kind, cur, job }); return job;
  }
  _neutral(out) { this.E.pass("solid", out, { uC: [0.5, 0.5, 0.5, 1] }); } // mapa gris mientras la IA todavía no respondió

  // ---------- IA: segmentación ----------
  async _seg(L, p, cur, out, f, st, u) {
    if (p.target === "pick") return this._pick(L, p, cur, out, f, st, u);
    const E = this.E, slow = ML.isSlow(), mate = f.sync && f.stack.find(l => l.on && l.type === "clones"); // con Clones en la pila se usa su tamaño: así la detección se hace una sola vez
    const S = p.res && p.res !== "auto" ? (f.sync ? +p.res : Math.min(+p.res, slow ? 256 : 320)) : f.sync ? (mate ? +mate.p.res || 480 : slow ? 320 : 480) : slow ? 256 : 320;
    const which = p.target === "largest" ? 0 : +p.which || 0, tone = p.target !== "largest" && p.tone === "id"; st.tone = tone;
    await this._aiMap(L, p, cur, f, st, "s|" + S + "|" + p.target + "|" + p.conf + "|" + which + (which ? p.order : "") + (tone ? "id" : ""), () => ML.model("seg").ms || 0, async () => {
      const r = Math.min(S / f.W, S / f.H), nw = Math.max(1, Math.round(f.W * r)), nh = Math.max(1, Math.round(f.H * r)), lb = ML.letterbox(E.readScaled(cur, nw, nh), nw, nh, S), xf = [nw / S, nh / S, lb.dx / S, lb.dy / S];
      const raw = await this._once("s|" + S, cur, () => ML.segRaw(lb.data, S)), R = await ML.segDetect(lb.data, S, { conf: p.conf, maxDet: 12, raw });
      // objetos con identidad: sirven para elegir uno, para el tono y como valores (cantidad, posición, tamaño, velocidad)
      const dets = R.dets.filter(d => p.target !== "person" || d.cls === 0); for (const d of dets) { d.b = [(d.l[0] - lb.dx) / nw, (d.l[1] - lb.dy) / nh, (d.l[2] - lb.dx) / nw, (d.l[3] - lb.dy) / nh]; d.mask = ML.detMask(R, d); d.sig = ML.maskSig(R, d, lb.data); let q = 0; for (const v of d.mask.a) if (v > 127) q++; d.a = q / (R.MW * R.MH * xf[0] * xf[1]); }
      const t = f.t || 0; if (!st.tr || st.stale || t < st.trT - 1e-4) st.tr = { n: 0, list: [] }; const objs = trackObjects(st.tr, dets, Math.max(0.5, st.trT != null ? (t - st.trT) * STEP : 1)); st.trT = t;
      const n = R.MW * R.MH, px = new Uint8Array(n * 4); let m;
      if (!which && !tone) { m = (await ML.segment(lb.data, S, { conf: p.conf, target: p.target, raw })).mask; for (let i = 0, j = 0; i < n; i++, j += 4) { px[j] = px[j + 1] = px[j + 2] = m[i]; px[j + 3] = 255; } return { px, w: R.MW, h: R.MH, xf, objs }; }
      let sel = objs.filter(o => p.order === "seen" || o.d); if (which) { sel.sort(p.order === "size" ? (a, b) => b.a - a.a : p.order === "x" ? (a, b) => a.cx - b.cx : (a, b) => a.id - b.id); sel = sel.slice(which - 1, which); }
      for (const o of sel) { if (!o.d) continue; const v = tone ? 0.2 + 0.8 * ((o.id * 0.618034 + 0.38) % 1) : 1, k = o.d.mask; for (let y = 0; y < k.h; y++) for (let x = 0; x < k.w; x++) { const al = k.a[y * k.w + x], j = ((k.y0 + y) * R.MW + k.x0 + x) * 4; if (al > px[j]) { px[j] = px[j + 2] = al; px[j + 1] = al * v; } } }
      for (let j = 3; j < px.length; j += 4) px[j] = 255; return { px, w: R.MW, h: R.MH, xf, ch: tone ? 2 : 1, objs }; });
    if (!st.map) return this._neutral(out);
    this._drawMap(st, p, 1, cur, out, f, u);
  }

  // ---------- clones (video): recorte del sujeto y copias atrasadas ----------
  async _clones(L, p, cur, out, f, st, u, s) {
    const E = this.E, { W, H } = f;
    if (!f.sync && !this.allowHeavyPreview) { E.pass("copy", out, {}, { uIn: (this.cfg && this.cfg.base) || cur }); return; } // se ven en la vista previa renderizada
    st.buf ||= new Map();
    // el desfase está en treintavos de segundo; por encima de 30 fps, si hay muchas copias, se guarda uno de cada dos cuadros (memoria)
    const frame = f.frame || 0, fk = (f.fps || STEP) / STEP, delay = Math.max(1, Math.round(p.delay * fk)), skip = fk > 1.4 && p.n * delay > 60 ? 2 : 1, at = q => skip > 1 ? q - (((q % skip) + skip) % skip) : q, c = this._toCanvas(cur);
    const S = +p.res || 480, r = Math.min(S / W, S / H), nw = Math.round(W * r), nh = Math.round(H * r);
    const lb = ML.letterbox(E.readScaled(cur, nw, nh), nw, nh, S), Rs = await segFrame(lb, W, H, S, p.conf, await this._once("s|" + S, cur, () => ML.segRaw(lb.data, S)));
    // qué se clona: los elegidos en el editor (lo resuelve la app, que conoce el video) o un criterio fijo
    const keep = p.target === "pick" ? (f.pickDets ? f.pickDets(Rs) : []) : p.target === "all" ? Rs.dets
      : p.target === "largest" ? (Rs.dets.length ? [Rs.dets.reduce((a, b) => (b.x2 - b.x1) * (b.y2 - b.y1) > (a.x2 - a.x1) * (a.y2 - a.y1) ? b : a)] : []) : Rs.dets.filter(d => d.cls === 0);
    const cut = await cutout(c, W, H, Rs, keep); if (cut && at(frame) === frame) st.buf.set(frame, cut);
    for (const k of [...st.buf.keys()]) if (k < at(frame - p.n * delay)) { st.buf.get(k).bmp.close(); st.buf.delete(k); }
    const x = c.getContext("2d"), INK = { blue: "#0078bf", pink: "#ff48b0" };
    const tint = (st.tint ||= document.createElement("canvas")), tx = tint.getContext("2d");
    const colorFor = k => p.pal === "amber" ? "#ffb547" : p.pal === "rainbow" ? `hsl(${(k / p.n * 300 + 20) % 360},90%,58%)` : p.pal === "inks" ? hexOf(k % 2 ? p.ink1 : p.ink2) : null;
    for (let k = p.n; k >= 1; k--) {
      const e = st.buf.get(at(frame - k * delay)); if (!e) continue;
      const alpha = p.opac * (p.fade ? 1 - (k - 1) / (p.n + 0.5) : 1), col = colorFor(k); let im = e.bmp;
      if (col && p.tintAmt > 0) { tint.width = e.bmp.width; tint.height = e.bmp.height; tx.globalCompositeOperation = "source-over"; tx.globalAlpha = 1; tx.drawImage(e.bmp, 0, 0);
        tx.globalCompositeOperation = "source-atop"; tx.globalAlpha = p.tintAmt; tx.fillStyle = col; tx.fillRect(0, 0, tint.width, tint.height); im = tint; }
      x.globalAlpha = alpha; x.globalCompositeOperation = { normal: "source-over", multiply: "multiply", screen: "screen", difference: "difference" }[p.cblend] || "source-over";
      x.drawImage(im, e.x + p.dx * k * W, e.y + p.dy * k * H);
    }
    x.globalAlpha = 1; x.globalCompositeOperation = "source-over";
    if (p.behind && cut) x.drawImage(cut.bmp, cut.x, cut.y);
    const ot = this._tmp(W, H, "rgba8"); E.upload(ot, c); E.pass("over", out, u, { ...s, uA: ot });
  }
}
Object.assign(Renderer.prototype, flowMethods);
