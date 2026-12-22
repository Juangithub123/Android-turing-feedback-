// Archivos y video: metadatos (fecha y GPS), lectura de cuadros y escritura de MP4.
// Con WebCodecs se usa Mediabunny: decodifica en orden (sin buscar cuadro por cuadro, que es lo que hacía lenta la
// exportación), aplica la rotación de los videos de teléfono y copia el audio sin recodificarlo.
// Sin WebCodecs (Firefox en Android) se buscan cuadros con <video> y se graba con MediaRecorder.
import { sleep, clamp } from "./util.js";

export const MB_VER = "1.66.1";
let mbP = null;
export const hasWebCodecs = () => typeof VideoEncoder !== "undefined" && typeof VideoDecoder !== "undefined" && typeof VideoFrame !== "undefined";
export function getMB() {
  if (!mbP) mbP = import(`https://cdn.jsdelivr.net/npm/mediabunny@${MB_VER}/dist/bundles/mediabunny.min.mjs`).catch(e => { mbP = null; throw e; });
  return mbP;
}

// ---------- metadatos ----------
function parseExif(buf) {
  const d = new DataView(buf); if (d.byteLength < 4 || d.getUint16(0) !== 0xFFD8) return {};
  let o = 2;
  while (o + 4 < d.byteLength) { const m = d.getUint16(o), len = d.getUint16(o + 2);
    if (m === 0xFFE1 && d.getUint32(o + 4) === 0x45786966) return readTiff(d, o + 10);
    if ((m & 0xFF00) !== 0xFF00) break; o += 2 + len; }
  return {};
}
function readTiff(d, t) {
  const le = d.getUint16(t) === 0x4949, u16 = p => d.getUint16(p, le), u32 = p => d.getUint32(p, le);
  const ifd = p => { const n = u16(p), r = {}; for (let i = 0; i < n; i++) { const e = p + 2 + i * 12; r[u16(e)] = { type: u16(e + 2), count: u32(e + 4), off: e + 8 }; } return r; };
  const str = e => { const p = e.count > 4 ? t + u32(e.off) : e.off; let s = ""; for (let i = 0; i < e.count - 1; i++) s += String.fromCharCode(d.getUint8(p + i)); return s; };
  const rats = e => { const p = t + u32(e.off), r = []; for (let i = 0; i < e.count; i++) r.push(u32(p + i * 8) / (u32(p + i * 8 + 4) || 1)); return r; };
  const dt = s => { const m = s.match(/(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/); return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null; };
  const out = {};
  try {
    const i0 = ifd(t + u32(t + 4));
    if (i0[0x8769]) { const ex = ifd(t + u32(i0[0x8769].off)); const e = ex[0x9003] || ex[0x9004]; if (e) out.date = dt(str(e)); }
    if (!out.date && i0[0x0132]) out.date = dt(str(i0[0x0132]));
    if (i0[0x8825]) { const g = ifd(t + u32(i0[0x8825].off));
      if (g[2] && g[4]) { const la = rats(g[2]), lo = rats(g[4]); let lat = la[0] + la[1] / 60 + la[2] / 3600, lon = lo[0] + lo[1] / 60 + lo[2] / 3600;
        if (g[1] && str(g[1]) === "S") lat = -lat; if (g[3] && str(g[3]) === "W") lon = -lon; if (lat || lon) out.gps = [lat, lon]; } }
  } catch { }
  if (!out.date) delete out.date;
  return out;
}
function parseMp4(bytes) {
  const out = {}, n = bytes.length;
  for (let i = 0; i < n - 30; i++) {
    if (bytes[i] === 0xA9 && bytes[i + 1] === 0x78 && bytes[i + 2] === 0x79 && bytes[i + 3] === 0x7A && !out.gps) {
      let s = ""; for (let k = i + 4; k < Math.min(n, i + 48); k++) s += String.fromCharCode(bytes[k]);
      const m = s.match(/([+-]\d+\.\d+)([+-]\d+\.\d+)/); if (m) out.gps = [+m[1], +m[2]]; }
    if (bytes[i] === 0x6D && bytes[i + 1] === 0x76 && bytes[i + 2] === 0x68 && bytes[i + 3] === 0x64 && !out.date) { // mvhd
      const v = bytes[i + 4], p = i + 8; let sec = 0;
      if (v === 0) sec = ((bytes[p] << 24) >>> 0) + (bytes[p + 1] << 16) + (bytes[p + 2] << 8) + bytes[p + 3]; else for (let k = 0; k < 8; k++) sec = sec * 256 + bytes[p + k];
      if (sec > 2082844800 + 86400 * 365 * 10) out.date = new Date((sec - 2082844800) * 1000); }
  }
  return out;
}
export async function readMeta(file, kind) {
  let m = {};
  try {
    if (kind === "img") m = parseExif(await file.slice(0, 256 * 1024).arrayBuffer());
    else { m = parseMp4(new Uint8Array(await file.slice(0, 1024 * 1024).arrayBuffer()));
      if ((!m.gps || !m.date) && file.size > 2 * 1024 * 1024) { const b = parseMp4(new Uint8Array(await file.slice(file.size - 2 * 1024 * 1024).arrayBuffer())); m.gps = m.gps || b.gps; m.date = m.date || b.date; } }
  } catch { }
  if (!m.date && file.lastModified) { m.date = new Date(file.lastModified); m.dateGuess = true; }
  return m;
}

// ---------- información de un video ----------
// usa Mediabunny si hay WebCodecs (duración exacta, cuadros por segundo, rotación, códecs); si no, el elemento <video>
export async function probeVideo(file, videoEl) {
  if (hasWebCodecs()) {
    try {
      const MB = await getMB();
      const input = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BlobSource(file) });
      const vt = await input.getPrimaryVideoTrack();
      if (vt) {
        const [w, h, dur, canDecode] = await Promise.all([vt.getDisplayWidth(), vt.getDisplayHeight(), input.computeDuration(), vt.canDecode()]);
        let fps = 30; try { const st = await vt.computePacketStats(90); if (isFinite(st.averagePacketRate) && st.averagePacketRate > 1) fps = st.averagePacketRate; } catch { }
        const at = await input.getPrimaryAudioTrack();
        return { w, h, dur, fps, codec: vt.codec, canDecode, audioCodec: at ? at.codec : null, mb: canDecode, input, vt, at };
      }
    } catch (e) { console.warn("Mediabunny no pudo leer el archivo, uso <video>:", e); }
  }
  // camino del elemento <video>
  const url = URL.createObjectURL(file); videoEl.src = url;
  await new Promise((res, rej) => { videoEl.onloadeddata = res; videoEl.onerror = () => rej(new Error("no se pudo abrir el video")); });
  let d = videoEl.duration;
  if (!isFinite(d)) { await seekEl(videoEl, 1e7); d = videoEl.duration; if (!isFinite(d)) d = videoEl.currentTime; await seekEl(videoEl, 0); }
  return { w: videoEl.videoWidth, h: videoEl.videoHeight, dur: d, fps: 30, codec: null, canDecode: false, audioCodec: null, mb: false, url };
}
export function seekEl(v, t) {
  return new Promise(res => { let done = false; const fin = () => { if (done) return; done = true; v.removeEventListener("seeked", fin); clearTimeout(to); res(); };
    const to = setTimeout(fin, 8000); v.addEventListener("seeked", fin); v.currentTime = t; });
}

// ---------- lectura de cuadros en instantes dados ----------
// times: lista creciente de segundos. Devuelve un generador async de {img, t} (img: canvas o <video>), al tamaño w×h.
// Lectura directa a la GPU: el cuadro decodificado sube sin pasar por un lienzo 2D (que en placas flojas puede tardar más que
// decodificar). put(frame, giro) lo copia ya achicado y girado. Si algo falla, el que llama sigue con readFrames desde ese cuadro.
const VREAD_KEY = "turing-studio-vread-v1";
export const vread = () => { try { return localStorage.getItem(VREAD_KEY) || ""; } catch { return ""; } }; // vacío: todavía no se midió en este equipo
export const setVread = v => { try { localStorage.setItem(VREAD_KEY, v); } catch { } };
export async function* readToGpu(item, times, put) {
  const MB = await getMB(), sink = new MB.VideoSampleSink(item.info.vt); let n = 0;
  for await (const s of sink.samplesAtTimestamps(times)) { if (!s) { if (!n) throw new Error("sin cuadro inicial"); } else { const fr = s.toVideoFrame(); try { put(fr, s.rotation || 0); } finally { fr.close(); s.close(); } } n++; yield n - 1; }
}
// Cuál de las dos lecturas conviene depende de la placa: se miden una vez, con unos cuadros del video que se va a exportar.
export async function pickReader(item, times, w, h, put, upload, finish) {
  const ts = times.slice(0, 9), run = async (gen, use) => { let k = 0, t = 0; for await (const f of gen) { if (use) use(f); if (k === 0) { finish(); t = performance.now(); } k++; } finish(); return k > 4 ? (performance.now() - t) / (k - 1) : Infinity; };
  try { const c = await run(readFrames(item, ts, w, h, null), f => upload(f.img)), g = await Promise.race([run(readToGpu(item, ts, put)), new Promise(r => setTimeout(() => r(Infinity), 15000))]); setVread(g < c * 0.9 ? "gpu" : "canvas"); } catch (e) { console.warn("Lectura directa no disponible:", e.message || e); setVread("canvas"); }
}
export async function* readFrames(item, times, w, h, videoEl) {
  const info = item.info;
  if (info && info.mb && info.vt) {
    const MB = await getMB();
    const sink = new MB.CanvasSink(info.vt, { width: w, height: h, fit: "fill", poolSize: 3 });
    let last = null;
    for await (const wc of sink.canvasesAtTimestamps(times)) { const c = wc ? wc.canvas : last; if (wc) last = wc.canvas; if (c) yield { img: c, t: wc ? wc.timestamp : 0 }; }
    return;
  }
  // sin WebCodecs: se busca cada instante (un poco después del inicio del cuadro, para no caer en el anterior)
  if (!videoEl.src || videoEl.src !== item.url) { videoEl.src = item.url; await new Promise(r => videoEl.onloadeddata = r); }
  videoEl.pause();
  for (const t of times) { await seekEl(videoEl, Math.min(t + 0.002, Math.max(0, item.dur - 0.01))); yield { img: videoEl, t }; }
}

// ---------- escritura ----------
// Algunos codificadores por hardware (p. ej. Intel HD 4000 en Windows) aceptan la configuración y después dejan de
// devolver cuadros: add() o finalize() quedan esperando para siempre. Cada paso tiene un límite; si se pasa, se recuerda
// en este navegador que hay que usar el codificador por software y el que llama puede reintentar.
const ENC_KEY = "turing-studio-enc-v1";
export function encHw() { try { return localStorage.getItem(ENC_KEY) || "no-preference"; } catch { return "no-preference"; } }
export function setEncHw(v) { try { if (v === "no-preference") localStorage.removeItem(ENC_KEY); else localStorage.setItem(ENC_KEY, v); } catch { } }
export class EncodeHang extends Error { constructor(soft) { super(soft ? "el codificador de video dejó de responder" : "el codificador de video por hardware dejó de responder"); this.encHang = true; this.soft = soft; } }
export function encGuard(p, ms, onHang) { let t; return Promise.race([p, new Promise((_, rej) => t = setTimeout(() => { const soft = encHw() === "prefer-software"; if (!soft) setEncHw("prefer-software"); if (onHang) onHang(); rej(new EncodeHang(soft)); }, ms))]).finally(() => clearTimeout(t)); }
// Escribe un MP4 desde un lienzo. add(t) captura el lienzo en ese instante. Copia el audio [start,end) del original
// si se pide (sin recodificar), intercalado con el video.
export class VideoWriter {
  static async create({ canvas, W, H, fps, audio = null, quality = "high", onWarn, sync = null }) {
    const w = new VideoWriter(); w.canvas = canvas; w.fps = fps; w.W = W; w.H = H; w.sync = sync;
    if (hasWebCodecs()) {
      try { await w._mb(audio, quality, onWarn); return w; } catch (e) { console.warn("WebCodecs no disponible para este tamaño, uso MediaRecorder:", e); }
    }
    await w._rec(); return w;
  }
  async _mb(audio, quality, onWarn) {
    const MB = await getMB(); this.MB = MB; this.kind = "mb";
    const codec = await MB.getFirstEncodableVideoCodec(["avc", "hevc", "vp9", "av1"], { width: this.W, height: this.H, frameRate: this.fps });
    if (!codec) throw new Error("ningún códec de video disponible para " + this.W + "×" + this.H);
    this.codec = codec;
    const fmt = new MB.Mp4OutputFormat({ fastStart: "in-memory" });
    this.out = new MB.Output({ format: fmt, target: new MB.BufferTarget() });
    this.hw = encHw(); this.nAdd = 0;
    this.vsrc = new MB.CanvasSource(this.canvas, { codec, bitrate: new MB.Quality(quality), keyFrameInterval: 2, hardwareAcceleration: this.hw });
    this.out.addVideoTrack(this.vsrc, { frameRate: this.fps });
    this.audio = null;
    if (audio && audio.track) {
      const ac = audio.track.codec;
      if (ac && fmt.getSupportedCodecs().includes(ac)) {
        this.asrc = new MB.EncodedAudioPacketSource(ac); this.out.addAudioTrack(this.asrc);
        this.audio = { ...audio, sink: new MB.EncodedPacketSink(audio.track), cfg: await audio.track.getDecoderConfig(), first: true, it: null, pending: null, done: false };
      } else if (onWarn) onWarn("El audio del original (" + ac + ") no se puede copiar a MP4; el video sale sin audio.");
    }
    await this.out.start();
  }
  async _pumpAudio(upTo) { // agrega los paquetes de audio hasta el instante upTo (segundos de salida)
    const a = this.audio; if (!a || a.done) return;
    if (!a.it) { const p0 = await a.sink.getPacket(a.start); a.it = a.sink.packets(p0 || undefined); }
    for (; ;) {
      let p = a.pending; a.pending = null;
      if (!p) { const r = await a.it.next(); if (r.done) { a.done = true; return; } p = r.value; }
      if (p.timestamp >= a.end) { a.done = true; return; }
      const ts = p.timestamp - a.start; if (ts + p.duration <= 0) continue;
      if (ts > upTo) { a.pending = p; return; }
      await this.asrc.add(p.clone({ timestamp: Math.max(0, ts) }), a.first ? { decoderConfig: a.cfg || undefined } : undefined); a.first = false;
    }
  }
  async add(i) {
    const t = i / this.fps;
    if (this.kind === "mb") { await this._pumpAudio(t); await encGuard(this.vsrc.add(t, 1 / this.fps), this.nAdd++ ? 15000 : 30000, () => this.out.cancel().catch(() => { })); return; }
    // MediaRecorder: se reanuda un instante por cuadro, así la duración de cada cuadro es la correcta aunque procesar tarde más.
    // Antes hay que esperar a que la GPU termine el cuadro (si no, esa espera queda grabada y el video sale más largo),
    // y se compensa lo que se haya pasado en los cuadros anteriores.
    if (this.sync) this.sync();
    const want = (i + 1) * 1000 / this.fps - (this.recMs || 0), t0 = performance.now();
    this.rec.resume(); this.track.requestFrame && this.track.requestFrame(); await sleep(Math.max(4, want)); this.rec.pause();
    this.recMs = (this.recMs || 0) + performance.now() - t0;
  }
  async finish() {
    if (this.kind === "mb") { await this._pumpAudio(1e9); await encGuard(this.out.finalize(), 45000, () => this.out.cancel().catch(() => { })); return { blob: new Blob([this.out.target.buffer], { type: "video/mp4" }), codec: this.codec, audio: !!(this.audio && !this.audio.first), ext: "mp4" }; }
    const done = new Promise(r => this.rec.onstop = r); this.rec.stop(); await done; this.track.stop(); // si queda viva, la próxima grabación sale con la duración mal
    const type = this.rec.mimeType || "video/webm"; return { blob: new Blob(this.chunks, { type }), codec: type, audio: false, ext: type.includes("mp4") ? "mp4" : "webm" };
  }
  async cancel() { try { if (this.kind === "mb") await this.out.cancel(); else { this.rec.stop(); this.track.stop(); } } catch { } }
  async _rec() {
    if (typeof MediaRecorder === "undefined" || !this.canvas.captureStream) throw new Error("este navegador no puede grabar video");
    this.kind = "rec";
    const st = this.canvas.captureStream(0); this.track = st.getVideoTracks()[0];
    const mime = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find(m => MediaRecorder.isTypeSupported(m)) || "";
    this.rec = new MediaRecorder(st, mime ? { mimeType: mime, videoBitsPerSecond: clamp(this.W * this.H * this.fps * 0.15, 2e6, 16e6) } : undefined);
    this.chunks = []; this.rec.ondataavailable = e => { if (e.data && e.data.size) this.chunks.push(e.data); };
    this.rec.start(); this.rec.pause(); this.codec = mime;
  }
}
