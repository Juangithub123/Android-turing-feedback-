// Movimiento con dirección (flujo óptico) y mapas de IA que lo siguen. Son métodos que se suman al Renderer.
//
// Flujo: para cada punto de este cuadro, de dónde venía en el anterior (en fracciones de la imagen). Lucas-Kanade piramidal
// en la GPU, a baja resolución. Se calcula una vez por cuadro e imagen, y lo comparten todas las capas.
//
// Mapas de IA: la profundidad o las personas se calculan cada tantos cuadros y en el medio el mapa se mueve con la imagen.
// En vez de deformar el mapa una y otra vez (se borronearía) se acumula el desplazamiento desde el cuadro en que se calculó.
import * as ML from "./ml.js";
import { clamp, now } from "./util.js";
import { lowMem } from "./device.js";

const STEP = 30;
export const flowMethods = {
  _shrink(src, w, h, fmt = "rgba8") { // achica de a mitades, sin saltearse píxeles
    let c = src; while (c.w / 2 >= w * 1.5 && c.h / 2 >= h * 1.5) { const n = this._tmp(Math.max(1, c.w >> 1), Math.max(1, c.h >> 1), "rgba8"); this.E.pass("down", n, { uHalf: [0.5 / c.w, 0.5 / c.h] }, { uIn: c }); c = n; }
    const o = this._tmp(w, h, fmt); this.E.pass("copy", o, {}, { uIn: c }); return o;
  },
  // devuelve { tex, tick, cut, k } o null si el equipo no puede. tick cambia en cada cuadro nuevo; cut: no hay continuidad con el anterior
  _flow(src, key, f) {
    const E = this.E; if (!E.floatRT || (E.bad && E.bad.has("fl_lk"))) return null;
    const hit = (this.flMemo ||= []).find(x => x.src === src); if (hit) return hit.r;
    const st = this._state("__fl:" + key), before = st.lastT, t = f.t || 0; st.used = this.rc;
    const jump = before != null && (t < before - 1e-4 || t - before > 0.6), tk = this._tick(st, f);
    const long = lowMem() ? 160 : 224, q = long / Math.max(f.W, f.H), w = Math.max(16, Math.round(f.W * q)), h = Math.max(16, Math.round(f.H * q));
    if (st.w !== w || st.h !== h) { if (st.py) st.py.flat().forEach(x => E.destroy(x)); if (st.f) E.destroy(st.f); st.f = null; st.py = [[], []]; st.w = w; st.h = h; st.n = 0; st.tickN = st.tickN || 0;
      for (let i = 0, a = w, b = h; i < 5 && Math.min(a, b) >= 10; i++, a = a >> 1, b = b >> 1) for (const P of st.py) { const x = E.tex(a, b, "rgba16f"); E.live.delete(x); P.push(x); } st.f = E.tex(w, h, "rgba16f"); E.live.delete(st.f); }
    if (tk.isNew || !st.n) {
      st.py.reverse(); const [C, P] = st.py; let g = this._shrink(src, w, h); C.forEach((x, i) => { E.pass("fl_grad", x, { uMono: i ? 1 : 0 }, { uIn: g }); g = x; });
      st.cut = jump || !st.n; if (!st.cut && f.sync) st.cut = this._sceneCut(C[Math.min(2, C.length - 1)], st); else if (f.sync) this._sceneCut(C[Math.min(2, C.length - 1)], st);
      if (st.cut) E.pass("solid", st.f, { uC: [0, 0, 0, 0] });
      else { let fl = null; for (let i = C.length - 1; i >= 0; i--) { const a = C[i], b = P[i];
          for (let n = 0; n < (i ? 2 : 1); n++) { const o = this._tmp(a.w, a.h, "rgba16f"); E.pass("fl_lk", o, { uHasF: fl ? 1 : 0 }, { uIn: a, uP: b, uF: fl }); fl = o; }
          const o = i ? this._tmp(a.w, a.h, "rgba16f") : st.f; E.pass("fl_smooth", o, {}, { uIn: a, uF: fl }); fl = o; } }
      st.n++; st.tickN++;
    }
    const r = { tex: st.f, tick: st.tickN, cut: st.cut, k: Math.max(0.05, tk.d * STEP) }; this.flMemo.push({ src, r }); return r;
  },
  // al exportar: ¿cambió la escena? (compara una miniatura; en la vista previa no, porque leer píxeles frena la GPU)
  _sceneCut(g, st) { const o = this._tmp(12, 12, "rgba8"); this.E.pass("copy", o, {}, { uIn: g }); const px = this.E.read(o), p = st.mini; st.mini = px; if (!p) return true; let d = 0; for (let i = 0; i < px.length; i += 4) d += Math.abs(px[i] - p[i]); return d / (px.length / 4) > 45; },
  _pruneFlows() { for (const [id, s] of this.st) if (id.startsWith("__fl:") && s.used !== this.rc) { this._killState(s); this.st.delete(id); } },

  // ---------- mapa de IA que sigue el movimiento ----------
  // st.acc: desplazamiento acumulado desde el cuadro del mapa; st.accP: desde el cuadro que se le pasó a la IA y todavía no respondió
  _advance(st, name, fl) {
    let a = st[name]; const w = fl.tex.w, h = fl.tex.h; if (a && a.p && (a.p.prev.w !== w || a.p.prev.h !== h)) { this.E.destroy(a.p.prev); this.E.destroy(a.p.cur); a = null; }
    if (!a) a = st[name] = { id: true, p: null }; if (!a.p) { const mk = () => { const x = this.E.tex(w, h, "rgba16f"); this.E.live.delete(x); return x; }; a.p = { prev: mk(), cur: mk() }; }
    this.E.pass("fl_add", a.p.cur, { uHasA: a.id ? 0 : 1 }, { uIn: fl.tex, uA: a.p.prev }); const x = a.p.prev; a.p.prev = a.p.cur; a.p.cur = x; a.id = false; // prev: el vigente
  },
  _aiMap(L, p, cur, f, st, kind, ms, run) {
    const E = this.E, vid = !!(f.isVideo || f.live), fk = f.inKey + "|" + kind, ck = this._mapKey(L, p, f, kind), fl = vid && p.track !== false ? this._flow(cur, cur === this.W0 ? "orig" : L.id, f) : null;
    if (fl && st.flTick !== fl.tick) { st.flTick = fl.tick;
      if (fl.cut) { if (st.acc) st.acc.id = true; if (st.accP) st.accP.id = true; st.stale = true; } else { if (st.map) this._advance(st, "acc", fl); if (st.pending || st.next) this._advance(st, "accP", fl); } }
    const commit = (n, fromAsync) => { // pasa el mapa nuevo a la posición de este cuadro y lo funde con el anterior
      const w = Math.max(1, Math.round(n.w * n.xf[0])), h = Math.max(1, Math.round(n.h * n.xf[1])), N = this._tmp(n.w, n.h, "rgba8"); E.upload(N, n.px, n.w, n.h);
      const lag = st.mapT == null ? 0 : Math.abs((f.t || 0) - st.mapT) * STEP / n.every, tw = st.map && vid && !st.stale && n.tw > 0 && (fl || !fromAsync) ? Math.pow(n.tw, lag > 0 ? Math.min(30, lag) : 1) : 0, o = E.tex(w, h); E.live.delete(o);
      const moved = a => a && !a.id && a.p ? a.p.prev : null, a1 = fromAsync ? moved(st.accP) : null, a2 = moved(st.acc);
      E.pass("m_commit", o, { uXf: n.xf, uHasF: a1 ? 1 : 0, uHasG: a2 ? 1 : 0, uW: tw }, { uIn: N, uFlow: a1, uOld: tw ? st.map : null, uFlow2: a2 });
      if (st.map) E.destroy(st.map); st.map = o; st.mapT = f.t || 0; st.stale = false; if (st.acc) st.acc.id = true;
    };
    if (st.next) { const n = st.next; st.next = null; commit(n, true); st.fk = n.fk === fk ? fk : st.fk; }
    if (ck && st.ck !== ck && this.maps.has(ck)) { const c = this.maps.get(ck); this.maps.delete(ck); this.maps.set(ck, c); const n = c.w * c.h, ch = c.ch || 1, px = new Uint8Array(n * 4); for (let i = 0, j = 0; i < n; i++, j += 4) { px[j] = c.g[i * ch]; px[j + 1] = c.g[i * ch + ch - 1]; px[j + 2] = px[j]; px[j + 3] = 255; }
      const id = st.acc; commit({ px, w: c.w, h: c.h, xf: c.xf || [1, 1, 0, 0], tw: 0, every: 1 }, false); st.ck = ck; st.fk = fk; st.lastF = f.frame || 0; if (c.objs) st.objs = c.objs; }
    // cada cuántos cuadros: lo elegido o, en automático, lo que tarde este equipo. Está en treintavos de segundo
    const auto = !(p.every > 0), n30 = auto ? (fl ? clamp(Math.ceil(ms() / 350), 1, 8) : 1) : p.every | 0, every = Math.max(1, Math.round(n30 * (f.fps || STEP) / STEP), f.mlEvery || 1), fr = f.frame || 0;
    const due = !st.map || !vid || st.stale || st.lastF == null || fr < st.lastF || fr >= st.lastF + every, rest = !vid || !fl || now() - (st.doneAt || 0) > Math.min(1500, ms() * 0.6); // en la vista previa, un respiro entre cálculo y cálculo
    if (st.fk !== fk && (f.sync ? due : !st.pending && !st.next && rest)) {
      const tw = clamp(p.temporal || 0, 0, 0.9), done = r => { if (st.dead) return null; st.doneAt = now(); if (r.objs) st.objs = r.objs; if (ck) { this._toCache(ck, r.px, r.w, r.h, r.xf, r.ch || 1, r.objs); } return { ...r, fk, tw: r.ch === 2 ? 0 : tw, every: Math.max(1, n30) }; };
      return (async () => {
        if (f.sync) { const n = done(await run()); if (n) { commit(n, false); st.fk = fk; st.lastF = fr; st.ck = ck; } return; }
        if (st.accP) st.accP.id = true; else st.accP = { id: true, p: null };
        st.pending = Promise.resolve(run()).then(r => { const n = done(r); if (n) { st.next = n; st.ck = ck; this.asyncVer.set(L.id, (this.asyncVer.get(L.id) || 0) + 1); } }).catch(e => { st.fk = null; console.warn(e); }).finally(() => { st.pending = null; this.onAsync(L.id); });
        st.fk = fk;
      })();
    }
  },
  // dibuja el mapa sobre este cuadro: lo mueve con el flujo acumulado y, si se pide, ajusta los bordes a los de la imagen
  _drawMap(st, p, mode, cur, out, f, u) {
    const E = this.E, a = st.acc && !st.acc.id && st.acc.p ? st.acc.p.prev : null; let m = st.map, fl = a; const edge = p.edge || 0;
    if (edge > 0.01) { const lo = this._tmp(m.w, m.h, "rgba8"); E.pass("m_warp", lo, { uHasF: a ? 1 : 0 }, { uIn: m, uFlow: a }); const col = this._shrink(cur, m.w, m.h), r = this._tmp(f.W, f.H, "rgba8");
      E.pass(lowMem() && !f.sync ? "m_refine3" : "m_refine", r, { uEdge: edge }, { uIn: cur, uA: lo, uB: col }); if (mode === 1) { const q = this._tmp(f.W, f.H, "rgba8"); E.pass("m_soft", q, {}, { uIn: r }); m = q; } else m = r; fl = null; }
    E.pass("g_map", out, { ...u, uMode: mode, uXf: [1, 1, 0, 0], uHasF: fl ? 1 : 0, uTone: st.tone ? 1 : 0, uOp: 1, uBlend: 0, uMaskMode: 0, uHasBase: 0 }, { uIn: cur, uA: m, uFlow: fl });
  },
};

// ---------- identidad de los objetos ----------
// enlaza las detecciones de este cuadro con las anteriores: caja, cercanía y colores. Cajas en 0..1 del cuadro.
export function trackObjects(tr, dets, k) {
  const used = new Set(), out = []; const iou = (a, b) => { const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]); if (w <= 0 || h <= 0) return 0; const i = w * h; return i / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i); };
  const pairs = []; tr.list.forEach((o, oi) => { const P = [o.b[0] + o.vx * k, o.b[1] + o.vy * k, o.b[2] + o.vx * k, o.b[3] + o.vy * k]; dets.forEach((d, di) => { const dd = Math.hypot((P[0] + P[2] - d.b[0] - d.b[2]) / 2, (P[1] + P[3] - d.b[1] - d.b[3]) / 2), size = Math.hypot(P[2] - P[0], P[3] - P[1]); if (dd > size * (0.8 + 0.2 * Math.min(4, o.lost)) || o.cls !== d.cls) return; let c = 0; if (o.sig && d.sig) for (let i = 0; i < 64; i++) c += Math.min(o.sig[i], d.sig[i]); pairs.push([iou(P, d.b) + 0.4 * (1 - dd / (size + 1e-6)) + 0.6 * c, oi, di]); }); });
  pairs.sort((a, b) => b[0] - a[0]); const om = new Map(); for (const [s, oi, di] of pairs) { if (s < 0.35 || om.has(oi) || used.has(di)) continue; om.set(oi, di); used.add(di); }
  tr.list.forEach((o, oi) => { if (om.has(oi)) { const d = dets[om.get(oi)], cx = (d.b[0] + d.b[2]) / 2, cy = (d.b[1] + d.b[3]) / 2; const sig = o.sig && d.sig ? o.sig.map((v, i) => v * 0.8 + d.sig[i] * 0.2) : d.sig; out.push({ id: o.id, cls: d.cls, b: d.b, sig, vx: (cx - o.cx) / k, vy: (cy - o.cy) / k, cx, cy, a: d.a, lost: 0, d }); }
    else if (o.lost + k < 45) out.push({ ...o, lost: o.lost + k, d: null }); });
  dets.forEach((d, di) => { if (!used.has(di)) out.push({ id: ++tr.n, cls: d.cls, b: d.b, sig: d.sig, vx: 0, vy: 0, cx: (d.b[0] + d.b[2]) / 2, cy: (d.b[1] + d.b[3]) / 2, a: d.a, lost: 0, d }); });
  tr.list = out; return out;
}
