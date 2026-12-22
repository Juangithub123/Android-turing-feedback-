// Proyectos: guardado automático en el equipo (IndexedDB) y archivo .turing para llevarlo a otro.
// Un proyecto guarda la pila de capas, los ajustes y, por archivo, encuadre, tramo, movimiento, trackeo, objetos elegidos y recorte.
// Las fotos y videos se guardan aparte (una sola vez) si entran; si no, queda anotado cuál era y se lo vuelve a buscar.
import { uid } from "./util.js";
import { lowMem } from "./device.js";

const DB = "turing-studio-db";
let dbP = null;
function db() {
  if (!dbP) dbP = new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => { for (const s of ["projects", "files", "cuts"]) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); };
    r.onsuccess = () => { r.result.onclose = r.result.onversionchange = () => { try { r.result.close(); } catch { } dbP = null; }; res(r.result); }; r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error("la base está ocupada en otra pestaña")); }).catch(e => { dbP = null; throw e; });
  return dbP;
}
const tx = async (store, mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(store, mode), r = fn(t.objectStore(store)); t.oncomplete = () => res(r && r.result); t.onerror = t.onabort = () => rej(t.error || new Error("no se pudo guardar")); }); };
const get = (s, k) => tx(s, "readonly", o => o.get(k)), put = (s, k, v) => tx(s, "readwrite", o => o.put(v, k)), del = (s, k) => tx(s, "readwrite", o => o.delete(k)), keys = s => tx(s, "readonly", o => o.getAllKeys());

// ---------- empaquetado: objetos con Map, Date y arreglos numéricos → texto + binario ----------
const TYPED = { Float32Array, Float64Array, Uint8Array, Int8Array, Uint8ClampedArray, Int32Array, Uint32Array };
function enc(v, bufs) {
  if (v === undefined || typeof v === "function") return null; if (typeof v === "number") return Number.isFinite(v) ? v : { $n: String(v) };
  if (v === null || typeof v !== "object") return v; if (v instanceof Date) return { $d: +v };
  if (ArrayBuffer.isView(v)) { bufs.push(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)); return { $b: bufs.length - 1, t: v.constructor.name }; }
  if (v instanceof Map) return { $m: [...v].map(([a, b]) => [enc(a, bufs), enc(b, bufs)]) };
  if (Array.isArray(v)) return v.map(x => enc(x, bufs)); const o = {}; for (const k in v) if (v[k] !== undefined) o[k] = enc(v[k], bufs); return o;
}
function dec(v, bin, idx) {
  if (v === null || typeof v !== "object") return v; if (Array.isArray(v)) return v.map(x => dec(x, bin, idx));
  if ("$n" in v) return Number(v.$n); if ("$d" in v) return new Date(v.$d); if ("$m" in v) return new Map(v.$m.map(([a, b]) => [dec(a, bin, idx), dec(b, bin, idx)]));
  if ("$b" in v) { const [o, n] = idx[v.$b], T = TYPED[v.t]; if (!T || o + n > bin.byteLength) throw new Error("archivo dañado"); return new T(bin.slice(o, o + n)); }
  const o = {}; for (const k of Object.keys(v)) if (k !== "__proto__") o[k] = dec(v[k], bin, idx); return o;
}
const hasZ = typeof CompressionStream !== "undefined" && typeof DecompressionStream !== "undefined";
const pipe = (b, s) => new Response(b.stream().pipeThrough(s)).blob();
export async function pack(obj) {
  const bufs = [], body = enc(obj, bufs), idx = []; let o = 0; for (const b of bufs) { idx.push([o, b.byteLength]); o += b.byteLength; }
  const head = new TextEncoder().encode(JSON.stringify({ body, idx })), n = new Uint8Array(4); new DataView(n.buffer).setUint32(0, head.length, true);
  const raw = new Blob([n, head, ...bufs]); return hasZ ? new Blob([new Uint8Array([1]), await pipe(raw, new CompressionStream("gzip"))]) : new Blob([new Uint8Array([0]), raw]);
}
export async function unpack(blob) {
  const z = new Uint8Array(await blob.slice(0, 1).arrayBuffer())[0]; let b = blob.slice(1); if (z === 1) { if (!hasZ) throw new Error("este navegador no puede leer el archivo: actualizalo"); b = await pipe(b, new DecompressionStream("gzip")); }
  const a = await b.arrayBuffer(), n = new DataView(a).getUint32(0, true); if (n > a.byteLength - 4) throw new Error("archivo dañado");
  const h = JSON.parse(new TextDecoder().decode(new Uint8Array(a, 4, n))); return dec(h.body, a.slice(4 + n), h.idx);
}

// ---------- de la app a un registro, y al revés ----------
const pick = (o, ks) => { const r = {}; for (const k of ks) if (o[k] !== undefined) r[k] = o[k]; return r; };
export function itemRecord(it) {
  const r = pick(it, ["id", "kind", "name", "crop", "trim", "meta", "thumb", "w", "h", "dur"]); r.motion = it.motion || null;
  r.fid = it.fid; r.file = it.file ? { name: it.file.name, size: it.file.size, type: it.file.type, mod: it.file.lastModified } : it.lost;
  r.track = it.track ? pick(it.track, ["step", "off", "n", "x", "y", "s", "key", "last", "rev"]) : null;
  r.objs = it.objs ? { ...pick(it.objs, ["key", "step", "subs", "nid", "fr", "rev", "n"]) } : null;
  return structuredClone(r);
}
export function itemRestore(r) { const it = { ...r, restored: true }; delete it.file; it.lost = r.file; if (!it.track) delete it.track; if (!it.objs) delete it.objs; if (!it.motion) delete it.motion;
  it.crop = { x: 0.5, y: 0.5, zoom: 1, ...(r.crop || {}) }; it.trim = Array.isArray(r.trim) ? r.trim : [0, 1]; it.meta ||= {}; if (it.thumb && !/^data:image\/(jpeg|png|webp);base64,[\w+/=]+$/.test(it.thumb)) it.thumb = null; return it; }
// el recorte (máscaras) va aparte y comprimido: es lo único pesado. Las de baja resolución se guardan en 8 bits
const cutPack = c => pack({ step: c.step, keys: c.keys, fr: c.fr, low: new Map([...c.low].filter(([k]) => c.keys.has(k)).map(([k, v]) => [k, Int8Array.from(v, x => Math.max(-127, Math.min(127, Math.round(x * 4))))])) });
async function cutUnpack(b) { const c = await unpack(b); return { step: c.step, keys: c.keys, fr: c.fr, low: new Map([...c.low].map(([k, v]) => [k, Float32Array.from(v, x => x / 4)])), rev: 1 }; }

// ---------- guardar y abrir ----------
let persisted = false;
async function room() { try { const e = await navigator.storage.estimate(); return Math.max(0, (e.quota || 0) - (e.usage || 0)); } catch { return 2e9; } }
const cutRev = new Map(); // fid → última versión del recorte guardada
// guarda el archivo de una foto o un video la primera vez. Devuelve false si no entra
async function keepFile(it) {
  if (!it.fid) it.fid = uid() + uid(); if (it.stored != null || !it.file) return it.stored;
  const max = lowMem() ? 700e6 : 3e9; if (it.file.size > max || it.file.size > (await room()) * 0.6) return it.stored = false;
  if (!persisted) { persisted = true; try { navigator.storage.persist && navigator.storage.persist(); } catch { } }
  try { await put("files", it.fid, new Blob([it.file], { type: it.file.type })); return it.stored = true; } catch (e) { console.warn("No se pudo guardar " + it.name + ":", e); return it.stored = false; }
}
export async function save(p, items, state) {
  const recs = []; let missing = 0, bytes = 0;
  for (const it of items) { if (it.file) { if (!(await keepFile(it))) missing++; else bytes += it.file.size; }
    if (it.cut && it.cut.fr.size) { if (cutRev.get(it.fid) !== it.cut.rev) { const rv = it.cut.rev; await put("cuts", it.fid, await cutPack(it.cut)); cutRev.set(it.fid, rv); } } else if (cutRev.has(it.fid)) { await del("cuts", it.fid); cutRev.delete(it.fid); }
    const r = itemRecord(it); r.stored = !!it.stored; recs.push(r); }
  const rec = { v: 1, id: p.id, name: p.name, created: p.created, updated: Date.now(), items: recs, bytes, ...structuredClone(state) };
  await put("projects", p.id, rec); return { missing, updated: rec.updated };
}
export async function list() {
  const ks = await keys("projects"), out = []; for (const k of ks) { const r = await get("projects", k); if (r) out.push({ id: r.id, name: r.name, updated: r.updated, created: r.created, n: r.items.length, bytes: r.bytes || 0, thumb: (r.items[r.cur] || r.items[0] || {}).thumb, look: r.lookName }); }
  return out.sort((a, b) => b.updated - a.updated);
}
async function hydrate(rec, fileOf) {
  const items = []; for (const r of rec.items) { const it = itemRestore(r), b = await fileOf(r); if (b) { const f = r.file || {}; it.file = new File([b], f.name || r.name || "archivo", { type: f.type || b.type, lastModified: f.mod || Date.now() }); it.stored = true; }
    const c = await get("cuts", r.fid).catch(() => null); if (c) try { it.cut = await cutUnpack(c); cutRev.set(r.fid, 1); } catch (e) { console.warn("Recorte ilegible:", e); } items.push(it); }
  return items;
}
export async function open(id) { const rec = await get("projects", id); if (!rec) throw new Error("ese proyecto ya no está"); return { rec, items: await hydrate(rec, r => get("files", r.fid)) }; }
export async function rename(id, name) { const r = await get("projects", id); if (r) { r.name = name; await put("projects", id, r); } }
export async function remove(id) {
  const r = await get("projects", id); if (!r) return; await del("projects", id); const used = new Set(); for (const k of await keys("projects")) for (const i of (await get("projects", k)).items) used.add(i.fid);
  for (const i of r.items) if (!used.has(i.fid)) { await del("files", i.fid); await del("cuts", i.fid); cutRev.delete(i.fid); }
}

// ---------- archivo .turing ----------
// "TURING1\n" · largo de la cabecera (4 bytes) · cabecera comprimida · fotos y videos tal cual, uno atrás del otro
const MAGIC = "TURING1\n";
export async function toFile(rec, items, withMedia) {
  const media = [], parts = []; let o = 0; const cuts = {};
  for (const it of items) { if (it.cut && it.cut.fr.size) cuts[it.fid] = new Uint8Array(await (await cutPack(it.cut)).arrayBuffer()); if (withMedia && it.file) { media.push({ fid: it.fid, off: o, len: it.file.size, type: it.file.type }); parts.push(it.file); o += it.file.size; } }
  const head = await pack({ v: 1, app: "Turing Studio", rec, cuts, media }), n = new Uint8Array(4); new DataView(n.buffer).setUint32(0, head.size, true);
  return new Blob([MAGIC, n, head, ...parts], { type: "application/octet-stream" });
}
export const isProject = f => /\.turing$/i.test(f.name);
export async function fromFile(file) {
  if (await file.slice(0, 8).text() !== MAGIC) throw new Error("no es un proyecto de Turing Studio");
  const n = new DataView(await file.slice(8, 12).arrayBuffer()).getUint32(0, true); if (n > file.size) throw new Error("el archivo está incompleto");
  const h = await unpack(file.slice(12, 12 + n)), at = 12 + n; if (!h.rec || !Array.isArray(h.rec.items) || !Array.isArray(h.rec.stack)) throw new Error("el archivo está dañado");
  // identificadores nuevos: abrir el mismo archivo dos veces no pisa nada
  const map = {}; h.rec.id = uid() + uid(); h.rec.name = String(h.rec.name || "Proyecto").slice(0, 60); for (const r of h.rec.items) { const f = uid() + uid(); map[r.fid] = f; r.fid = f; r.id = uid(); r.name = String(r.name || "archivo"); if (r.kind !== "vid") r.kind = "img"; }
  for (const k in h.cuts || {}) if (map[k]) await put("cuts", map[k], new Blob([h.cuts[k]]));
  const med = {}; for (const m of h.media || []) if (map[m.fid] && at + m.off + m.len <= file.size) med[map[m.fid]] = file.slice(at + m.off, at + m.off + m.len, m.type);
  const items = await hydrate(h.rec, r => med[r.fid] || null); for (const it of items) if (it.file) it.stored = null; // todavía no está en este equipo: lo guarda el próximo guardado
  return { rec: h.rec, items };
}
