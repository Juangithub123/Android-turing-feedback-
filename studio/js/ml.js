// Modelos de IA con ONNX Runtime Web: profundidad (Depth Anything V2 Small o MiDaS small) y segmentación (YOLO11n-seg).
// - Las sesiones se crean de a una: dos creaciones a la vez hacen fallar a ONNX Runtime ("multiple calls to initWasm")
//   y un modelo quedaba sin cargar aunque la interfaz pareciera lista (era el problema de la profundidad en el teléfono).
// - Después de crear la sesión se hace una inferencia de calentamiento con límite de tiempo; si WebGPU falla o tarda
//   demasiado, se pasa a la CPU y se recuerda para la próxima.
// - Con aislamiento entre orígenes (lo activa el service worker) la CPU usa varios núcleos.
import { Emitter, fetchCached, store, clamp } from "./util.js";

export const ORT_VER = "1.29.0";
const ORT_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VER}/dist/`;
const PROFILE_KEY = "turing-studio-device-v1";
export const events = new Emitter(); // "status" (key, info)

export const MODELS = {
  depth: { url: new URL("../../vision/depth-anything-v2-small-q8.onnx", import.meta.url).href, label: "profundidad precisa", mb: 27, kind: "depth", opts: { extra: { session: { disable_quant_qdq: "1" } } } },
  depthFast: { url: new URL("../models/midas-small-q8.onnx", import.meta.url).href, label: "profundidad rápida", mb: 17, kind: "depth", fixed: 256, opts: { extra: { session: { disable_quant_qdq: "1" } } } },
  seg: { url: new URL("../../vision/yolo11n-seg.onnx", import.meta.url).href, label: "segmentación", mb: 12, kind: "seg" },
};
export const settings = { ep: "auto" }; // "auto" | "webgpu" | "wasm" (lo cambia la app desde Ajustes)

let ortP = null;
export function threads() { return self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1; }
export function getOrt() {
  if (!ortP) ortP = import(ORT_BASE + "ort.webgpu.min.mjs").then(m => {
    const ort = m.InferenceSession ? m : m.default;
    ort.env.wasm.wasmPaths = ORT_BASE; ort.env.wasm.numThreads = threads(); ort.env.logLevel = "error";
    return ort;
  }).catch(e => { ortP = null; throw new Error("no se pudo cargar ONNX Runtime (¿sin conexión?): " + e.message); });
  return ortP;
}
let gpuP = null;
export function gpuAvailable() {
  if (!gpuP) gpuP = (async () => { if (!navigator.gpu) return false; try { return !!(await navigator.gpu.requestAdapter()); } catch { return false; } })();
  return gpuP;
}
export const profile = () => store.get(PROFILE_KEY, {});
export const saveProfile = p => store.set(PROFILE_KEY, { ...profile(), ...p });

let createChain = Promise.resolve();
function serialCreate(fn) { const r = createChain.then(fn); createChain = r.catch(() => { }); return r; }
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);

class Model {
  constructor(key) { this.key = key; this.def = MODELS[key]; this.state = "idle"; this.sess = null; this.ep = null; this.ms = 0; this.err = null; this.runQ = Promise.resolve(); }
  info(extra = {}) { return { state: this.state, ep: this.ep, ms: this.ms, err: this.err, label: this.def.label, ...extra }; }
  status(s, extra) { this.state = s; events.emit("status", this.key, this.info(extra)); }
  async chooseEp() {
    const gpu = await gpuAvailable();
    if (settings.ep === "wasm" || !gpu) return "wasm";
    if (settings.ep === "webgpu") return "webgpu";
    const pr = profile().ep || {}; return pr[this.key] || "webgpu";
  }
  load() {
    if (this.sess) return Promise.resolve(this);
    if (this.loading) return this.loading;
    this.loading = (async () => {
      try {
        this.err = null;
        const ort = await getOrt();
        const buf = await fetchCached(this.def.url, "turing-vision-models", f => this.status("downloading", { progress: f }));
        let ep = await this.chooseEp();
        this.status("preparing", { ep });
        const make = e => serialCreate(() => ort.InferenceSession.create(buf, { executionProviders: [e], graphOptimizationLevel: "all", ...(this.def.opts || {}) }));
        try {
          this.sess = await make(ep); this.ep = ep;
          await withTimeout(this.warmup(ort), ep === "webgpu" ? 30000 : 120000, "la primera inferencia tardó demasiado");
        } catch (e) {
          if (ep !== "webgpu") throw e;
          console.warn("WebGPU falló para " + this.key + ", sigo en CPU:", e);
          this.status("preparing", { ep: "wasm", note: "WebGPU falló (" + e.message + "): uso la CPU" });
          const pr = profile(); saveProfile({ ep: { ...(pr.ep || {}), [this.key]: "wasm" } });
          this.sess = await make("wasm"); this.ep = "wasm"; await this.warmup(ort);
        }
        this.status("ready");
        return this;
      } catch (e) { this.err = e.message || String(e); this.sess = null; this.status("error"); throw e; }
      finally { this.loading = null; }
    })();
    return this.loading;
  }
  async warmup(ort) {
    const [w, h] = this.def.kind === "seg" ? [320, 320] : this.def.fixed ? [this.def.fixed, this.def.fixed] : [266, 266];
    const t0 = performance.now(); await this.sess.run({ [this.sess.inputNames[0]]: new ort.Tensor("float32", new Float32Array(3 * w * h).fill(0.4), [1, 3, h, w]) });
    this.ms = performance.now() - t0;
  }
  // las inferencias de un mismo modelo van en fila
  run(feeds) {
    const r = this.runQ.then(async () => { const t0 = performance.now(); const out = await this.sess.run(feeds); const dt = performance.now() - t0; this.ms = this.ms ? this.ms * 0.7 + dt * 0.3 : dt; return out; });
    this.runQ = r.catch(() => { }); return r;
  }
  dispose() { try { this.sess && this.sess.release && this.sess.release(); } catch { } this.sess = null; this.state = "idle"; }
}
const models = {};
export const model = key => (models[key] ||= new Model(key));
export function resetModels() { for (const m of Object.values(models)) m.dispose(); }

// ---------- profundidad ----------
// tamaño de entrada: MiDaS fijo 256×256; Depth Anything con el lado largo = res y ambos lados múltiplos de 14
export function depthInputSize(key, w, h, res = 266) {
  const d = MODELS[key]; if (d.fixed) return [d.fixed, d.fixed];
  const q = v => Math.max(112, Math.round(v / 14) * 14);
  return w >= h ? [q(res), q(res * h / w)] : [q(res * w / h), q(res)];
}
// rgba: RGBA de w×h ya escalado al tamaño de entrada. Devuelve profundidad relativa inversa (más alto = más cerca) y percentiles.
export async function depthRaw(key, rgba, w, h) {
  const m = model(key); await m.load(); const ort = await getOrt();
  const A = w * h, inp = new Float32Array(3 * A), mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  for (let i = 0, j = 0; i < A; i++, j += 4) for (let c = 0; c < 3; c++) inp[c * A + i] = (rgba[j + c] / 255 - mean[c]) / std[c];
  const out = (await m.run({ [m.sess.inputNames[0]]: new ort.Tensor("float32", inp, [1, 3, h, w]) }))[m.sess.outputNames[0]];
  const ow = out.dims[out.dims.length - 1], oh = out.dims[out.dims.length - 2], D = out.data;
  const step = Math.max(1, Math.floor(D.length / 4000)), smp = []; for (let i = 0; i < D.length; i += step) smp.push(D[i]); smp.sort((a, b) => a - b);
  return { data: D, w: ow, h: oh, lo: smp[Math.floor(smp.length * 0.02)], hi: smp[Math.floor(smp.length * 0.98)] };
}

// ---------- segmentación ----------
// rgba: S×S con la imagen en letterbox (gris 114 alrededor). Devuelve detecciones (en píxeles de S) y la máscara combinada
export async function segment(rgba, S, { conf = 0.35, target = "person", maxDet = 12 } = {}) {
  const m = model("seg"); await m.load(); const ort = await getOrt();
  const A = S * S, inp = new Float32Array(3 * A);
  for (let i = 0, j = 0; i < A; i++, j += 4) { inp[i] = rgba[j] / 255; inp[i + A] = rgba[j + 1] / 255; inp[i + 2 * A] = rgba[j + 2] / 255; }
  const res = await m.run({ [m.sess.inputNames[0]]: new ort.Tensor("float32", inp, [1, 3, S, S]) });
  let det = null, proto = null; for (const k of m.sess.outputNames) { const t = res[k]; if (t.dims.length === 3) det = t; else proto = t; }
  const C = det.dims[1], N = det.dims[2], NM = proto.dims[1], nc = C - 4 - NM, D = det.data, cand = [];
  for (let i = 0; i < N; i++) { let best = -1, bs = conf; for (let c = 0; c < nc; c++) { const s = D[(4 + c) * N + i]; if (s > bs) { bs = s; best = c; } }
    if (best < 0 || (target === "person" && best !== 0)) continue;
    const cx = D[i], cy = D[N + i], bw = D[2 * N + i], bh = D[3 * N + i]; cand.push({ i, cls: best, score: bs, x1: cx - bw / 2, y1: cy - bh / 2, x2: cx + bw / 2, y2: cy + bh / 2 }); }
  cand.sort((a, b) => b.score - a.score);
  const iou = (a, b) => { const w = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)), h = Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1)), i = w * h; return i / ((a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - i + 1e-9); };
  let keep = []; for (const d of cand) { if (keep.length >= maxDet) break; if (!keep.some(k => k.cls === d.cls && iou(k, d) > 0.45)) keep.push(d); }
  if (target === "largest" && keep.length) keep = [keep.reduce((a, b) => (b.x2 - b.x1) * (b.y2 - b.y1) > (a.x2 - a.x1) * (a.y2 - a.y1) ? b : a)];
  const MH = proto.dims[2], MW = proto.dims[3], PA = MH * MW, PD = proto.data, sc = MW / S, mask = new Uint8Array(PA), coef = new Float32Array(NM);
  for (const d of keep) {
    for (let k = 0; k < NM; k++) coef[k] = D[(4 + nc + k) * N + d.i];
    const x0 = Math.max(0, Math.floor(d.x1 * sc)), x1 = Math.min(MW, Math.ceil(d.x2 * sc)), y0 = Math.max(0, Math.floor(d.y1 * sc)), y1 = Math.min(MH, Math.ceil(d.y2 * sc));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const idx = y * MW + x; let v = 0; for (let k = 0; k < NM; k++) v += coef[k] * PD[k * PA + idx];
      const al = clamp(1 / (1 + Math.exp(-v)), 0, 1) * 255; if (al > mask[idx]) mask[idx] = al; }
  }
  return { dets: keep, mask, MW, MH };
}
// arma el letterbox S×S a partir de un RGBA de nw×nh
export function letterbox(rgba, nw, nh, S) {
  const out = new Uint8Array(S * S * 4).fill(114), dx = (S - nw) >> 1, dy = (S - nh) >> 1;
  for (let y = 0; y < nh; y++) { out.set(rgba.subarray(y * nw * 4, (y + 1) * nw * 4), ((y + dy) * S + dx) * 4); }
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  return { data: out, dx, dy };
}

// ---------- detección con máscara por objeto (editor de objetos y clones) ----------
// Como segment(), pero devuelve cada detección con sus coeficientes para armar su propia máscara (detMask).
// Cajas en píxeles del letterbox S×S. dets.l = [x1,y1,x2,y2].
export async function segDetect(rgba, S, { conf = 0.35, maxDet = 24 } = {}) {
  const m = model("seg"); await m.load(); const ort = await getOrt();
  const A = S * S, inp = new Float32Array(3 * A);
  for (let i = 0, j = 0; i < A; i++, j += 4) { inp[i] = rgba[j] / 255; inp[i + A] = rgba[j + 1] / 255; inp[i + 2 * A] = rgba[j + 2] / 255; }
  const res = await m.run({ [m.sess.inputNames[0]]: new ort.Tensor("float32", inp, [1, 3, S, S]) });
  let det = null, proto = null; for (const k of m.sess.outputNames) { const t = res[k]; if (t.dims.length === 3) det = t; else proto = t; }
  const C = det.dims[1], N = det.dims[2], NM = proto.dims[1], nc = C - 4 - NM, D = det.data, cand = [];
  for (let i = 0; i < N; i++) { let best = -1, bs = conf; for (let c = 0; c < nc; c++) { const s = D[(4 + c) * N + i]; if (s > bs) { bs = s; best = c; } }
    if (best < 0) continue; const cx = D[i], cy = D[N + i], bw = D[2 * N + i], bh = D[3 * N + i]; cand.push({ cls: best, score: bs, i, l: [cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2] }); }
  cand.sort((a, b) => b.score - a.score);
  const dets = []; for (const d of cand) { if (dets.length >= maxDet) break; if (!dets.some(k => boxIoU(k.l, d.l) > (k.cls === d.cls ? 0.45 : 0.85))) dets.push(d); }
  for (const d of dets) { d.coef = new Float32Array(NM); for (let k = 0; k < NM; k++) d.coef[k] = D[(4 + nc + k) * N + d.i]; }
  return { dets, PD: proto.data, NM, MH: proto.dims[2], MW: proto.dims[3], S };
}
export const boxIoU = (a, b) => { const i = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1])); return i / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i + 1e-9); };
// máscara de una detección (alfa 0–255) en la resolución de los prototipos, recortada a su caja
export function detMask(R, d) {
  const sc = R.MW / R.S, PA = R.MH * R.MW, x0 = clamp(Math.floor(d.l[0] * sc), 0, R.MW - 1), x1 = clamp(Math.ceil(d.l[2] * sc), x0 + 1, R.MW), y0 = clamp(Math.floor(d.l[1] * sc), 0, R.MH - 1), y1 = clamp(Math.ceil(d.l[3] * sc), y0 + 1, R.MH), w = x1 - x0, h = y1 - y0, a = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const idx = (y0 + y) * R.MW + x0 + x; let v = 0; for (let k = 0; k < R.NM; k++) v += d.coef[k] * R.PD[k * PA + idx]; a[y * w + x] = clamp((1 / (1 + Math.exp(-v)) - 0.35) / 0.3, 0, 1) * 255; }
  return { x0, y0, w, h, a };
}
// histograma de color 4×4×4 de lo que cae dentro de la máscara (px: el letterbox RGBA): no confunde a una persona con otra
export function maskSig(R, d, px) {
  const m = d.mask, f = R.S / R.MW, h = new Float32Array(64); let n = 0;
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) { if (m.a[y * m.w + x] < 128) continue; const j = 4 * (Math.floor((m.y0 + y + 0.5) * f) * R.S + Math.floor((m.x0 + x + 0.5) * f)); h[(px[j] >> 6) * 16 + (px[j + 1] >> 6) * 4 + (px[j + 2] >> 6)]++; n++; }
  if (n) for (let i = 0; i < 64; i++) h[i] /= n; return h;
}
export const COCO = ["persona","bicicleta","auto","moto","avión","colectivo","tren","camión","barco","semáforo","hidrante","señal de pare","parquímetro","banco","pájaro","gato","perro","caballo","oveja","vaca","elefante","oso","cebra","jirafa","mochila","paraguas","cartera","corbata","valija","frisbee","esquís","snowboard","pelota","barrilete","bate","guante","skate","tabla de surf","raqueta","botella","copa","taza","tenedor","cuchillo","cuchara","bol","banana","manzana","sándwich","naranja","brócoli","zanahoria","pancho","pizza","dona","torta","silla","sillón","planta","cama","mesa","inodoro","tele","notebook","mouse","control remoto","teclado","celular","microondas","horno","tostadora","pileta","heladera","libro","reloj","florero","tijera","peluche","secador","cepillo de dientes"];
