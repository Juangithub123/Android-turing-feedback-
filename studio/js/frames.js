// Lectura de cuadros para los trackeos (punto, objetos, recorte). Buscar cada cuadro en el <video> obliga a decodificar desde
// el keyframe anterior todas las veces; acá se decodifica en orden con Mediabunny y se busca solo si eso no se puede o falla.
//   const fr = openFrames(it, times, { long, video }); const src = await fr.at(i); … fr.close();
// times: segundos, crecientes o decrecientes. at(i) se pide con i creciente (se puede saltear). Hacia atrás se lee de a
// tandas chicas, con tope de memoria.
import { getMB, seekEl } from "./media.js";
import { lowMem } from "./device.js";

const WAIT = 12000; // si el decodificador no entrega en este tiempo, se sigue buscando en el <video>
const limit = (p, ms) => { let t; return Promise.race([p, new Promise((_, rej) => t = setTimeout(() => rej(new Error("el decodificador no respondió")), ms))]).finally(() => clearTimeout(t)); };

export function openFrames(it, times, { long = 1280, video }) {
  const back = times.length > 1 && times[1] < times[0], k = Math.min(1, long / Math.max(it.w, it.h));
  const w = 2 * Math.max(1, Math.round(it.w * k / 2)), h = 2 * Math.max(1, Math.round(it.h * k / 2));
  let ok = !!(it.info && it.info.mb && it.info.vt), sink = null, gen = null, pos = -1, last = null, closed = false;
  const stopGen = () => { const g = gen; gen = null; if (g) Promise.resolve(g.return && g.return()).catch(() => { }); };
  const fail = e => { console.warn("Lectura en orden no disponible, busco cuadro por cuadro:", e.message || e); ok = false; stopGen(); tanda = null; };
  const seek = async i => { await seekEl(video, times[i]); return video; };
  const getSink = async () => { if (!sink) { const MB = await limit(getMB(), WAIT); sink = new MB.CanvasSink(it.info.vt, { width: w, height: h, fit: "fill", poolSize: 2 }); } return sink; };
  // hacia atrás: cuadros de a tandas, copiados (el decodificador recicla sus lienzos)
  let tanda = null; const pool = [], M = Math.max(3, Math.min(16, Math.floor((lowMem() ? 32e6 : 64e6) / (w * h * 4))));
  async function loadBack(i) {
    const b = Math.min(times.length, i + M), idx = []; for (let j = b - 1; j >= i; j--) idx.push(j);
    const s = await getSink(), got = new Map(); let n = 0; gen = s.canvasesAtTimestamps(idx.map(j => times[j]));
    for (;;) { const r = await limit(gen.next(), WAIT); if (r.done) break; const c = r.value && r.value.canvas; if (!c) throw new Error("cuadro vacío");
      const o = pool[n] || (pool[n] = document.createElement("canvas")); if (o.width !== w || o.height !== h) { o.width = w; o.height = h; }
      o.getContext("2d").drawImage(c, 0, 0, w, h); got.set(idx[n++], o); }
    gen = null; tanda = got;
  }
  // los lienzos vienen achicados: se les anota el tamaño del original para dibujarlos en su lugar (drawView)
  const tag = c => { c.srcW = it.w; c.srcH = it.h; return c; };
  return {
    get ordered() { return ok; }, w, h,
    async at(i) {
      if (closed) throw new Error("lectura cerrada");
      if (!ok) return seek(i);
      try {
        if (back) { if (!tanda || !tanda.has(i)) await loadBack(i); if (tanda.has(i)) return tag(tanda.get(i)); throw new Error("falta un cuadro"); }
        if (i <= pos && last) return tag(last);
        if (!gen) { const a = i; pos = a - 1; gen = (await getSink()).canvasesAtTimestamps(times.slice(a)); }
        while (pos < i) { const r = await limit(gen.next(), WAIT); if (r.done) throw new Error("se terminó antes"); pos++; if (r.value) last = r.value.canvas; }
        if (!last) throw new Error("cuadro vacío"); return tag(last);
      } catch (e) { if (closed) throw e; fail(e); return seek(i); }
    },
    close() { closed = true; stopGen(); for (const c of pool) c.width = c.height = 1; tanda = last = null; },
  };
}
