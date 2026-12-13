// Utilidades compartidas de Turing Studio.
export const $ = id => document.getElementById(id);
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const deep = o => JSON.parse(JSON.stringify(o));
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const uid = () => Math.random().toString(36).slice(2, 9);
export const hex3 = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
export const median = a => { const s = Float64Array.from(a).sort(); return s.length ? s[s.length >> 1] : 0; };
export const fmtS = s => { s = Math.max(0, s); return Math.floor(s / 60) + ":" + (s % 60).toFixed(1).padStart(4, "0"); };
export const fmtTime = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + " s" : Math.floor(s / 60) + " min " + String(s % 60).padStart(2, "0") + " s"; };
export function stamp() { const d = new Date(), z = n => String(n).padStart(2, "0"); return d.getFullYear() + z(d.getMonth() + 1) + z(d.getDate()) + "-" + z(d.getHours()) + z(d.getMinutes()) + z(d.getSeconds()); }
export const even = v => 2 * Math.max(1, Math.round(v / 2));
export const now = () => performance.now();

let toastT;
export function toast(msg, ms = 3200) {
  const t = $("toast"); if (!t) return;
  t.textContent = msg; t.classList.remove("off"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add("off"), ms);
}
// pequeño emisor de eventos
export class Emitter {
  constructor() { this.h = {}; }
  on(e, f) { (this.h[e] ||= []).push(f); return () => this.off(e, f); }
  off(e, f) { this.h[e] = (this.h[e] || []).filter(x => x !== f); }
  emit(e, ...a) { for (const f of this.h[e] || []) try { f(...a); } catch (err) { console.error(err); } }
}
// almacenamiento local que nunca rompe (modo privado, cuota llena)
export const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } },
};
// descarga con progreso y caché (Cache API), usada para los modelos
export async function fetchCached(url, cacheName, onp) {
  let cache = null;
  try { cache = await caches.open(cacheName); const hit = await cache.match(new URL(url, location.href).href) || await cache.match(url); if (hit) return new Uint8Array(await hit.arrayBuffer()); } catch { cache = null; }
  const r = await fetch(url); if (!r.ok) throw new Error("HTTP " + r.status + " al bajar " + url.split("/").pop());
  const tot = +r.headers.get("content-length") || 0, rd = r.body.getReader(), parts = []; let got = 0;
  for (; ;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onp && onp(tot ? got / tot : 0, got); }
  const buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
  if (cache) try { await cache.put(new URL(url, location.href).href, new Response(buf)); } catch { }
  return buf;
}
