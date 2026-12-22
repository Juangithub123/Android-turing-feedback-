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
  // recorte tocando la imagen: MobileSAM (codificador, una vez por cuadro) + decodificador de SAM (rápido, en CPU, una vez por toque)
  samEnc: { url: new URL("../models/mobile-sam-encoder.onnx", import.meta.url).href, label: "recorte (lectura del cuadro)", mb: 28, kind: "samenc", fixed: 1024 },
  samDec: { url: new URL("../models/sam-decoder.onnx", import.meta.url).href, label: "recorte", mb: 17, kind: "samdec", cpu: true },
};
export const settings = { ep: "auto" }; // "auto" | "webgpu" | "wasm" (lo cambia la app desde Ajustes)

// Dos instancias de ONNX Runtime: la de GPU (ort.webgpu) y una solo de CPU (ort.wasm). Son módulos WASM separados: si una
// inferencia de WebGPU se cuelga (el teléfono no responde), no arrastra a la CPU, que antes quedaba esperando atrás de ella.
export function threads() { return self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1; }
const ortPs = {};
// El worker se apaga solo si en este equipo falló (se recuerda), y con ?noproxy para comparar.
const PROXY_KEY = "turing-studio-mlworker-v1";
export const useProxy = () => { try { return localStorage.getItem(PROXY_KEY) !== "no" && !/[?&]noproxy\b/.test(location.search); } catch { return true; } };
const isProxy = ort => !!(ort && ort.env.wasm.proxy);
const noProxy = () => { try { localStorage.setItem(PROXY_KEY, "no"); } catch { } };
function dropProxy(e) { console.warn("La IA en un worker falló, sigo en el hilo principal:", e);
  // las sesiones viejas viven en el worker que falló: se rearman todas
  ortPs.cpu = null; proxyOff = true; for (const m of Object.values(models)) if (m.ep === "wasm" && m.sess) { m.sess = null; m.state = "idle"; } }
let proxyOff = false;
export function getOrt(kind = "gpu") {
  if (!ortPs[kind]) ortPs[kind] = import(ORT_BASE + (kind === "cpu" ? (proxyOff ? "ort.wasm.bundle.min.mjs" : "ort.wasm.min.mjs") : "ort.webgpu.min.mjs")).then(m => {
    const ort = m.InferenceSession ? m : m.default;
    ort.env.wasm.wasmPaths = ORT_BASE; ort.env.wasm.numThreads = threads(); ort.env.logLevel = "error";
    if (kind === "cpu" && !proxyOff && useProxy()) ort.env.wasm.proxy = true; // la inferencia corre en un worker: la página no se congela mientras calcula
    return ort;
  }).catch(e => { ortPs[kind] = null; throw new Error("no se pudo cargar ONNX Runtime (¿sin conexión?): " + e.message); });
  return ortPs[kind];
}
let gpuP = null;
export function gpuAvailable() {
  if (!gpuP) gpuP = (async () => { if (!navigator.gpu) return false; try { return !!(await navigator.gpu.requestAdapter()); } catch { return false; } })();
  return gpuP;
}
export const profile = () => store.get(PROFILE_KEY, {});
export const saveProfile = p => store.set(PROFILE_KEY, { ...profile(), ...p });

let createChain = Promise.resolve();
// una creación que no termina no bloquea a las demás: la fila sigue a los 60 s
function serialCreate(fn) { const r = createChain.then(fn); createChain = Promise.race([r.catch(() => { }), new Promise(res => setTimeout(res, 60000))]); return r; }
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);

class Model {
  constructor(key) { this.key = key; this.def = MODELS[key]; this.state = "idle"; this.sess = null; this.ep = null; this.ms = 0; this.err = null; this.runQ = Promise.resolve(); }
  info(extra = {}) { return { state: this.state, ep: this.ep, ms: this.ms, err: this.err, label: this.def.label, ...extra }; }
  status(s, extra) { this.state = s; events.emit("status", this.key, this.info(extra)); }
  async chooseEp() {
    const gpu = await gpuAvailable();
    if (settings.ep === "wasm" || !gpu || this.def.cpu) return "wasm";
    if (settings.ep === "webgpu") return "webgpu";
    const pr = profile().ep || {}; return pr[this.key] || "webgpu";
  }
  load() {
    if (this.sess) return Promise.resolve(this);
    if (this.loading) return this.loading;
    this.loading = (async () => {
      let ep = null, note = "";
      // mientras prepara, muestra cuántos segundos lleva: así se ve si está avanzando o trabado
      let tick = null;
      try {
        this.err = null;
        const buf = await fetchCached(this.def.url, "turing-vision-models", f => this.status("downloading", { progress: f }));
        ep = await this.chooseEp(); this.status("preparing", { ep, secs: 0 }); const t1 = performance.now();
        tick = setInterval(() => this.status("preparing", { ep, note, secs: Math.round((performance.now() - t1) / 1000) }), 1000);
        const up = async (e, ort) => { this.ort = ort; note = "creando la sesión"; this.sess = await withTimeout(this.create(ort, buf, e), 60000, "crear la sesión tardó demasiado"); this.ep = e;
          note = "primera inferencia"; await withTimeout(this.warmup(ort), e === "webgpu" ? 30000 : 120000, "la primera inferencia tardó demasiado"); };
        // en CPU se prueba primero con un worker aparte; si este navegador no lo banca, en el hilo principal como antes
        const cpuUp = async () => { const ort = await getOrt("cpu"); try { await up("wasm", ort); } catch (e) { if (!isProxy(ort)) throw e; this.sess = null; dropProxy(e); await up("wasm", await getOrt("cpu")); noProxy(); } }; // se recuerda solo si sin worker anduvo (si era la conexión, no)
        try {
          if (ep === "webgpu") await up(ep, await getOrt("gpu")); else await cpuUp();
        } catch (e) {
          if (ep !== "webgpu") throw e;
          console.warn("WebGPU falló para " + this.key + ", sigo en CPU:", e);
          try { this.sess && this.sess.release && this.sess.release(); } catch { }
          this.sess = null; ep = "wasm"; note = "WebGPU falló (" + e.message + "): uso la CPU";
          const pr = profile(); saveProfile({ ep: { ...(pr.ep || {}), [this.key]: "wasm" } });
          await cpuUp(); note = "WebGPU falló (" + e.message + "): uso la CPU";
        }
        this.status("ready");
        return this;
      } catch (e) { this.err = e.message || String(e); this.sess = null; this.status("error"); throw e; }
      finally { clearInterval(tick); this.loading = null; }
    })();
    return this.loading;
  }
  create(ort, buf, e) { return serialCreate(() => ort.InferenceSession.create(buf, { executionProviders: [e], graphOptimizationLevel: "all", ...(this.def.opts || {}) })); }
  async warmup(ort) {
    if (this.def.kind === "samdec") { const t0 = performance.now(); await this.sess.run(samFeeds(ort, new Float32Array(256 * 64 * 64), [{ x: 512, y: 512, l: 1 }], null, null, 64, 64)); this.ms = performance.now() - t0; return; }
    const [w, h] = this.def.kind === "seg" ? [320, 320] : this.def.fixed ? [this.def.fixed, this.def.fixed] : [266, 266];
    const t0 = performance.now(); await this.sess.run({ [this.sess.inputNames[0]]: new ort.Tensor("float32", new Float32Array(3 * w * h).fill(0.4), [1, 3, h, w]) });
    this.ms = performance.now() - t0;
  }
  // las inferencias de un mismo modelo van en fila. En GPU, una que no termina (driver colgado) no deja la fila trabada
  // para siempre: pasado el límite, el modelo se rearma en la CPU y lo recuerda para la próxima
  run(feeds) {
    const r = this.runQ.then(async () => {
      if (!this.sess) throw new Error("el modelo se está rearmando");
      const t0 = performance.now(), gpu = this.ep === "webgpu", sess = this.sess, prox = !gpu && isProxy(this.ort);
      try {
        const out = gpu ? await withTimeout(sess.run(feeds), Math.min(60000, Math.max(15000, this.ms * 10)), "una inferencia en WebGPU no terminó") : prox ? await withTimeout(sess.run(feeds), Math.max(90000, this.ms * 20), "la IA en segundo plano no respondió") : await sess.run(feeds);
        const dt = performance.now() - t0; this.ms = this.ms ? this.ms * 0.7 + dt * 0.3 : dt; return out;
      } catch (e) { if (gpu && this.sess === sess) this.toCpu(e); else if (prox && this.sess === sess) { dropProxy(e); this.load().then(noProxy).catch(() => { }); } throw e; }
    });
    this.runQ = r.catch(() => { }); return r;
  }
  toCpu(e) {
    console.warn("WebGPU se colgó o falló en " + this.key + ", paso a la CPU:", e);
    const pr = profile(); saveProfile({ ep: { ...(pr.ep || {}), [this.key]: "wasm" } });
    if (settings.ep === "webgpu") settings.ep = "auto";
    this.sess = null; this.ep = null; this.err = null; // no se libera: si la GPU está colgada, liberar también se cuelga
    this.status("idle", { note: "WebGPU se trabó: sigo en CPU" }); this.load().catch(() => { });
  }
  dispose() { try { this.sess && this.sess.release && this.sess.release(); } catch { } this.sess = null; this.state = "idle"; }
}
const models = {};
export const model = key => (models[key] ||= new Model(key));
// ¿hay algún modelo preparándose? (la vista previa baja el ritmo para no competir por la GPU)
export const loadingNow = () => Object.values(models).some(m => m.loading);
export function resetModels() { for (const m of Object.values(models)) m.dispose(); }

// ---------- profundidad ----------
// tamaño de entrada: MiDaS fijo 256×256; Depth Anything con el lado largo = res y ambos lados múltiplos de 14
export function depthInputSize(key, w, h, res = 266) {
  const d = MODELS[key]; if (d.fixed) return [d.fixed, d.fixed];
  const q = v => Math.max(112, Math.round(v / 14) * 14);
  return w >= h ? [q(res), q(res * h / w)] : [q(res * w / h), q(res)];
}
// rgba: RGBA de w×h ya escalado al tamaño de entrada. Devuelve profundidad relativa inversa (más alto = más cerca) y percentiles.
export const calls = { depth: 0, seg: 0 }; // cuántas veces corrió la IA (para probar la caché)
export async function depthRaw(key, rgba, w, h) {
  calls.depth++;
  const m = model(key); await m.load(); const ort = m.ort;
  const A = w * h, inp = new Float32Array(3 * A), mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  for (let i = 0, j = 0; i < A; i++, j += 4) for (let c = 0; c < 3; c++) inp[c * A + i] = (rgba[j + c] / 255 - mean[c]) / std[c];
  const out = (await m.run({ [m.sess.inputNames[0]]: new ort.Tensor("float32", inp, [1, 3, h, w]) }))[m.sess.outputNames[0]];
  const ow = out.dims[out.dims.length - 1], oh = out.dims[out.dims.length - 2], D = out.data;
  const step = Math.max(1, Math.floor(D.length / 4000)), smp = []; for (let i = 0; i < D.length; i += step) smp.push(D[i]); smp.sort((a, b) => a - b);
  return { data: D, w: ow, h: oh, lo: smp[Math.floor(smp.length * 0.02)], hi: smp[Math.floor(smp.length * 0.98)] };
}

// ---------- segmentación ----------
// rgba: S×S con la imagen en letterbox (gris 114 alrededor). Devuelve detecciones (en píxeles de S) y la máscara combinada
// la corrida del modelo, sin interpretar: Personas y objetos y Clones comparten una sola por cuadro (ver Renderer._segRaw)
export async function segRaw(rgba, S) {
  calls.seg++;
  const m = model("seg"); await m.load(); const ort = m.ort, A = S * S, inp = new Float32Array(3 * A);
  for (let i = 0, j = 0; i < A; i++, j += 4) { inp[i] = rgba[j] / 255; inp[i + A] = rgba[j + 1] / 255; inp[i + 2 * A] = rgba[j + 2] / 255; }
  const res = await m.run({ [m.sess.inputNames[0]]: new ort.Tensor("float32", inp, [1, 3, S, S]) }); m.lastS = S;
  let det = null, proto = null; for (const k in res) { const t = res[k]; if (t.dims.length === 3) det = t; else proto = t; }
  return { det, proto };
}
export async function segment(rgba, S, { conf = 0.35, target = "person", maxDet = 12, raw = null } = {}) {
  const { det, proto } = raw || await segRaw(rgba, S);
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
// ¿la IA va lenta en este equipo? (CPU de gama baja): se usa menos resolución por defecto
let slowAI = null; export const isSlow = () => { const m = model("seg"); if (slowAI === null && m.ep && m.lastS) slowAI = m.ep === "wasm" && m.ms * (320 / m.lastS) ** 2 > 350; return slowAI ?? (navigator.deviceMemory <= 4 && !gpuKnown); };
let gpuKnown = false; gpuAvailable().then(v => gpuKnown = v);
export async function segDetect(rgba, S, { conf = 0.35, maxDet = 24, raw = null } = {}) {
  const { det, proto } = raw || await segRaw(rgba, S);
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

// ---------- recorte tocando la imagen (Segment Anything: MobileSAM) ----------
// La imagen va con el lado largo a 1024 y relleno abajo/derecha hasta 1024×1024. Los puntos y la caja van en esas coordenadas.
export const SAM = 1024, SAM_LOW = 256;
export function samSize(w, h) { const k = SAM / Math.max(w, h); return [Math.round(w * k), Math.round(h * k)]; }
// rgba: w×h ya escalado con samSize. Devuelve el "embedding" del cuadro (se calcula una vez y sirve para todos los toques)
export async function samEncode(rgba, w, h) {
  const m = model("samEnc"); await m.load(); const ort = m.ort, A = SAM * SAM, inp = new Float32Array(3 * A);
  const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * SAM + x, j = (y * w + x) * 4; for (let c = 0; c < 3; c++) inp[c * A + i] = (rgba[j + c] / 255 - mean[c]) / std[c]; }
  const out = (await m.run({ [m.sess.inputNames[0]]: new ort.Tensor("float32", inp, [1, 3, SAM, SAM]) }))[m.sess.outputNames[0]];
  return { data: out.data.slice ? out.data.slice() : Float32Array.from(out.data), dims: out.dims.slice(), w, h };
}
function samFeeds(ort, emb, pts, box, prev, ow, oh, dims = [1, 256, 64, 64]) {
  const c = [], l = [];
  for (const p of pts) { c.push(p.x, p.y); l.push(p.l); }
  if (box) { c.push(box[0], box[1], box[2], box[3]); l.push(2, 3); } else { c.push(0, 0); l.push(-1); }
  return {
    image_embeddings: new ort.Tensor("float32", emb.slice(), dims), // copias: el worker se queda con el buffer que recibe
    point_coords: new ort.Tensor("float32", new Float32Array(c), [1, l.length, 2]),
    point_labels: new ort.Tensor("float32", new Float32Array(l), [1, l.length]),
    mask_input: new ort.Tensor("float32", prev ? prev.slice() : new Float32Array(SAM_LOW * SAM_LOW), [1, 1, SAM_LOW, SAM_LOW]),
    has_mask_input: new ort.Tensor("float32", new Float32Array([prev ? 1 : 0]), [1]),
    orig_im_size: new ort.Tensor("float32", new Float32Array([oh, ow]), [2]),
  };
}
// enc: resultado de samEncode. pts: [{x, y, l: 1 sumar / 0 restar}] en coordenadas de enc (w×h). box: [x0, y0, x1, y1] o null.
// prev: máscara de baja resolución anterior (afina o sigue). Devuelve la máscara (0..255, mw×mh) con la misma forma que el cuadro.
export async function samDecode(enc, pts, box, prev, mw, mh, opts = {}) {
  const m = model("samDec"); await m.load(); const ort = m.ort;
  const res = await m.run(samFeeds(ort, enc.data, pts, box, prev, mw, mh, enc.dims));
  const masks = res.masks, iou = res.iou_predictions.data, low = res.low_res_masks;
  const H = masks.dims[2], W = masks.dims[3], n = W * H, md = masks.data, a = new Uint8Array(n);
  let bi = 0; for (let i = 1; i < iou.length; i++) if (iou[i] > iou[bi]) bi = i;
  // un solo toque es ambiguo (¿el pétalo o la flor?): entre las opciones casi tan seguras como la mejor, la más grande.
  // Con más puntos o con caja, la de mayor confianza.
  // Tiene que incluir el punto tocado y no ser casi toda la imagen (eso suele ser el fondo).
  if (opts.whole && iou.length > 1) { const areaOf = i => { let c = 0; for (let j = 0; j < n; j++) if (md[i * n + j] > 0) c++; return c; };
    const at = opts.whole, px = Math.min(W - 1, Math.max(0, Math.round(at.x * W))), py = Math.min(H - 1, Math.max(0, Math.round(at.y * H))), has = i => md[i * n + py * W + px] > 0;
    let ba = has(bi) ? areaOf(bi) : -1; for (let i = 0; i < iou.length; i++) if (i !== bi && iou[i] >= Math.max(0.75, iou[bi] - 0.15) && has(i)) { const ar = areaOf(i); if (ar > ba && ar < n * 0.6) { ba = ar; bi = i; } } }
  let area = 0; for (let i = 0; i < n; i++) { const v = md[bi * n + i], s = 1 / (1 + Math.exp(-v * 2)); a[i] = s * 255; if (v > 0) area++; }
  const ln = SAM_LOW * SAM_LOW, lowOut = Float32Array.from(low.data.subarray ? low.data.subarray(bi * ln, bi * ln + ln) : Array.prototype.slice.call(low.data, bi * ln, bi * ln + ln));
  return { w: W, h: H, a, low: lowOut, iou: iou[bi], area: area / n, pick: bi, cands: Array.from(iou, (v, i) => { let c = 0; for (let j = 0; j < n; j++) if (md[i * n + j] > 0) c++; return [+v.toFixed(3), +(c / n).toFixed(3)]; }) };
}
