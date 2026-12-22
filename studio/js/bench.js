// Medición del teléfono: GPU (capas a varios tamaños), lectura de píxeles, pixel sorting en CPU, IA en GPU y CPU,
// y codificación/decodificación de video. Devuelve números que se pueden pegar en el chat y una recomendación.
import { Renderer } from "./render.js";
import { lookStack, newLayer } from "./catalog.js";
import { pixelSort } from "./cpu.js";
import { encGuard, encHw } from "./media.js";
import { gpuSort, canGpuSort } from "./gpusort.js";
import { fetchCached, median, sleep, even } from "./util.js";

const now = () => performance.now();
const LONG = [480, 720, 960, 1280]; // lado largo de la vista previa
const STACKS = {
  liviana: () => [newLayer("grade", { p: { temp: 0.2, con: 0.1 } }), newLayer("grain", { p: { amt: 0.25 } }), newLayer("vignette", { p: { amt: 0.2 } })],
  pelicula: () => lookStack("Tibio"), // grade + halación + glow + viñeta + grano
  pesada: () => [...lookStack("Tibio"), newLayer("dispersion", { p: { amt: 0.4 } }), newLayer("flare", { p: { amt: 0.5 } }), newLayer("glitch", { p: { amt: 0.4 } })],
};

function testImage(w, h) { // imagen sintética con luces, bordes y textura (para que halación, sorting y bordes trabajen)
  const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d");
  const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, "#14233a"); g.addColorStop(0.5, "#b0703a"); g.addColorStop(1, "#f0e2c0"); x.fillStyle = g; x.fillRect(0, 0, w, h);
  let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 160; i++) { x.fillStyle = `hsla(${r() * 360},70%,${30 + r() * 60}%,${0.3 + r() * 0.6})`; x.beginPath(); x.arc(r() * w, r() * h, 4 + r() * w * 0.06, 0, 7); x.fill(); }
  for (let i = 0; i < 12; i++) { x.fillStyle = "#fff"; x.beginPath(); x.arc(r() * w, r() * h * 0.5, 3 + r() * 8, 0, 7); x.fill(); }
  return c;
}

async function timeIt(fn, n, warm = 1) { for (let i = 0; i < warm; i++) await fn(); const ts = []; for (let i = 0; i < n; i++) { const t0 = now(); await fn(); ts.push(now() - t0); } return median(ts); }

export async function runBench({ E, ML, getMB, hasWebCodecs, VERSION }, onp = () => { }, cancelled = () => false) {
  const res = { ver: VERSION, date: new Date().toISOString().slice(0, 16).replace("T", " "), device: {}, gpu: {}, cpu: {}, ml: {}, video: {} };
  const ua = navigator.userAgent, brand = (navigator.userAgentData && navigator.userAgentData.brands || []).map(b => b.brand).filter(b => !/Not.?A.?Brand|Chromium/i.test(b)).join("/");
  const gpuOk = await ML.gpuAvailable();
  res.device = { ua: ua.replace(/\s*\(KHTML, like Gecko\)/, ""), brand: brand || (/Firefox\//.test(ua) ? "Firefox" : ""), cores: navigator.hardwareConcurrency || 0, mem: navigator.deviceMemory || 0,
    screen: Math.round(screen.width * devicePixelRatio) + "×" + Math.round(screen.height * devicePixelRatio), gl: E.renderer, maxTex: E.maxTex, floatRT: E.floatRT,
    webgpu: gpuOk, webcodecs: hasWebCodecs(), coi: !!self.crossOriginIsolated, threads: ML.threads() };
  const step = (f, m) => { onp(f, m); return sleep(0); };

  // ---------- GPU ----------
  const R = new Renderer(E), img = testImage(1080, 1350), src = E.sourceTex(null, img.width, img.height); E.upload(src, img);
  try {
    let k = 0; const total = LONG.length * Object.keys(STACKS).length;
    for (const L of LONG) {
      const H = even(L), W = even(L * 0.8), view = { cx: 540, cy: 675, sw: 1080, sh: 1350, angle: 0 };
      res.gpu[L] = {};
      for (const [name, mk] of Object.entries(STACKS)) {
        if (cancelled()) throw new Error("cancelado");
        await step(k++ / total * 0.25, "GPU: " + name + " a " + W + "×" + H);
        const stack = mk(); let fr = 0;
        res.gpu[L][name] = await timeIt(async () => { const t = await R.render({ srcTex: src, srcW: 1080, srcH: 1350, view, W, H, stack, t: fr / 30, frame: fr++, fps: 30, animating: true, sync: true, still: false, srcKey: "b", frameKey: "b" + fr }); E.present(t); E.finish(); }, 6, 2);
      }
    }
    await step(0.26, "Lectura de píxeles");
    const t1080 = E.tex(1080, 1350); E.pass("copy", t1080, {}, { uIn: src });
    res.gpu.read = await timeIt(() => { E.read(t1080); }, 5); E.destroy(t1080);
    // ---------- CPU: pixel sorting ----------
    await step(0.28, "Pixel sorting en CPU");
    const sm = document.createElement("canvas"); sm.width = 540; sm.height = 675; sm.getContext("2d").drawImage(img, 0, 0, 540, 675);
    const px = sm.getContext("2d").getImageData(0, 0, 540, 675).data;
    const sp = newLayer("pixelsort").p;
    res.cpu.sort540 = await timeIt(() => { pixelSort(new Uint8ClampedArray(px), 540, 675, sp, null, 0); }, 3);
    res.cpu.sort540ang = await timeIt(() => { pixelSort(new Uint8ClampedArray(px), 540, 675, { ...sp, ang: 30 }, null, 0); }, 2);
    if (canGpuSort(E)) { await step(0.29, "Pixel sorting en GPU");
      const s5 = E.tex(540, 675), d5 = E.tex(540, 675), tl = []; E.upload(s5, new Uint8Array(px.buffer), 540, 675);
      const gs = o => { gpuSort(E, s5, null, d5, o, 0, (w, h, f) => { const t = E.tex(w, h, f); tl.push(t); return t; }); E.finish(); for (const t of tl.splice(0)) E.release(t); };
      try { res.gpu.sort540 = await timeIt(() => gs(sp), 3); res.gpu.sort540ang = await timeIt(() => gs({ ...sp, ang: 30 }), 2); } catch (e) { res.gpu.sortErr = e.message; }
      E.destroy(s5); E.destroy(d5); }
  } finally { R.reset(); E.destroy(src); E.trim(); }

  // ---------- IA ----------
  const ort = await ML.getOrt();
  const eps = gpuOk ? ["webgpu", "wasm"] : ["wasm"];
  const keys = ["depthFast", "seg", "depth"];
  let k = 0;
  for (const key of keys) {
    const def = ML.MODELS[key]; res.ml[key] = {};
    let buf;
    try { buf = await fetchCached(def.url, "turing-vision-models", f => onp(0.3 + (k / (keys.length * eps.length)) * 0.5, "Bajando " + def.label + " " + Math.round(f * 100) + "%")); }
    catch (e) { res.ml[key].err = "descarga: " + e.message; k += eps.length; continue; }
    for (const ep of eps) {
      if (cancelled()) throw new Error("cancelado");
      await step(0.3 + (k++ / (keys.length * eps.length)) * 0.5, def.label + " en " + (ep === "webgpu" ? "GPU" : "CPU"));
      const r = {}; let sess = null;
      try {
        let t0 = now();
        sess = await Promise.race([ort.InferenceSession.create(buf, { executionProviders: [ep], graphOptimizationLevel: "all", ...(def.opts || {}) }), sleep(90000).then(() => { throw new Error("crear tardó más de 90 s"); })]);
        r.create = now() - t0;
        const [w, h] = def.kind === "seg" ? [320, 320] : def.fixed ? [def.fixed, def.fixed] : ML.depthInputSize(key, 1080, 1350, 266);
        const feed = () => ({ [sess.inputNames[0]]: new ort.Tensor("float32", new Float32Array(3 * w * h).fill(0.4), [1, 3, h, w]) });
        t0 = now(); await Promise.race([sess.run(feed()), sleep(90000).then(() => { throw new Error("la primera inferencia tardó más de 90 s"); })]); r.first = now() - t0;
        const ts = []; for (let i = 0; i < 4; i++) { t0 = now(); await sess.run(feed()); ts.push(now() - t0); if (ts[0] > 3000) break; }
        r.ms = median(ts); r.size = w + "×" + h;
      } catch (e) { r.err = (e && e.message || String(e)).slice(0, 120); }
      try { sess && sess.release && await sess.release(); } catch { }
      res.ml[key][ep] = r;
    }
  }

  // ---------- video ----------
  if (hasWebCodecs()) {
    try {
      await step(0.82, "Codificando video de prueba");
      const MB = await getMB(), W = 1080, H = 1350, fps = 30, n = 45;
      const c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d");
      const codec = await encGuard(MB.getFirstEncodableVideoCodec(["avc", "hevc", "vp9", "av1"], { width: W, height: H, frameRate: fps }), 20000);
      if (!codec) throw new Error("sin códec para 1080×1350");
      let out = null, encMs = 0, hw = encHw(), hung = "";
      for (let tries = 0; tries < 2; tries++) {
        hw = encHw(); out = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: "in-memory" }), target: new MB.BufferTarget() });
        const o = out, vs = new MB.CanvasSource(c, { codec, bitrate: new MB.Quality("high"), keyFrameInterval: 2, hardwareAcceleration: hw }); o.addVideoTrack(vs, { frameRate: fps }); await o.start();
        const kill = () => o.cancel().catch(() => { });
        try {
          const t0 = now();
          for (let i = 0; i < n; i++) { x.drawImage(img, -i * 4, 0); x.fillStyle = "#000"; x.fillText(String(i), 20, 40); await encGuard(vs.add(i / fps, 1 / fps), i ? 15000 : 30000, kill); onp(0.82 + 0.08 * i / n, "Codificando video de prueba · " + (i + 1) + " de " + n); }
          await encGuard(o.finalize(), 45000, kill); encMs = now() - t0; break;
        } catch (e) { if (!e.encHang || e.soft) throw e; hung = "el codificador por hardware se colgó; se usa el de software"; await step(0.82, "Codificando video de prueba (software)"); }
      }
      res.video = { codec, encFps: n / encMs * 1000, hw: hw === "prefer-software" ? "software" : "auto", note: hung };
      await step(0.9, "Decodificando video de prueba");
      const inp = new MB.Input({ source: new MB.BufferSource(out.target.buffer), formats: MB.ALL_FORMATS }), vt = await inp.getPrimaryVideoTrack();
      const sink = new MB.CanvasSink(vt, { width: 540, height: 676, fit: "fill", poolSize: 2 }); let m = 0; const t1 = now();
      let tm; const dec = (async () => { for await (const fr of sink.canvases()) { if (fr) m++; } })();
      await Promise.race([dec, new Promise((_, rej) => tm = setTimeout(() => rej(new Error("el decodificador de video dejó de responder")), 60000))]).finally(() => clearTimeout(tm));
      res.video.decFps = m / (now() - t1) * 1000;
      // el mismo video, directo a la placa: dice si lo lento es decodificar o copiar a un lienzo
      try { await step(0.95, "Decodificando directo a la placa"); const s2 = new MB.VideoSampleSink(vt), tg = E.tex(540, 676, "rgba8", true); E.live.delete(tg); let k = 0; const t2 = now();
        const d2 = (async () => { for await (const q of s2.samples()) { const fr = q.toVideoFrame(); E.uploadFrame(tg, fr, 0); fr.close(); q.close(); k++; } E.finish(); })(); await Promise.race([d2, sleep(60000).then(() => { throw new Error("no respondió"); })]); res.video.gpuFps = k / (now() - t2) * 1000; E.destroy(tg); } catch (e) { res.video.gpuErr = e.message; }
    } catch (e) { res.video.err = e.message; }
  } else res.video = { err: "sin WebCodecs: se exporta grabando en tiempo real" };
  onp(1, "Listo");
  return res;
}

const f0 = v => v == null ? "—" : Math.round(v) + "";
export function benchText(r) {
  const d = r.device, L = [];
  L.push("Turing Studio " + r.ver + " · medición " + r.date);
  L.push("Navegador: " + (d.brand ? d.brand + " · " : "") + d.ua);
  L.push("Núcleos " + d.cores + (d.mem ? " · RAM ~" + d.mem + " GB" : "") + " · pantalla " + d.screen);
  L.push("GPU: " + d.gl + " · textura máx " + d.maxTex + (d.floatRT ? " · float" : " · sin float"));
  L.push("WebGPU " + (d.webgpu ? "sí" : "no") + " · WebCodecs " + (d.webcodecs ? "sí" : "no") + " · aislado " + (d.coi ? "sí (" + d.threads + " hilos)" : "no (1 hilo)"));
  L.push(""); L.push("Capas en GPU (ms por cuadro; liviana / película / pesada):");
  for (const k of LONG) { const g = r.gpu[k]; if (g) L.push("  " + Math.round(k * 0.8) + "×" + k + ": " + f0(g.liviana) + " / " + f0(g.pelicula) + " / " + f0(g.pesada)); }
  L.push("Lectura de píxeles 1080×1350: " + f0(r.gpu.read) + " ms");
  L.push("Pixel sorting 540×675 en CPU: " + f0(r.cpu.sort540) + " ms (en ángulo: " + f0(r.cpu.sort540ang) + " ms)");
  L.push("Pixel sorting 540×675 en GPU: " + (r.gpu.sortErr ? "error: " + r.gpu.sortErr : r.gpu.sort540 == null ? "no disponible" : f0(r.gpu.sort540) + " ms (en ángulo: " + f0(r.gpu.sort540ang) + " ms)"));
  L.push(""); L.push("IA (crear sesión / primera / siguientes, ms):");
  const lab = { depthFast: "Profundidad rápida", depth: "Profundidad precisa", seg: "Segmentación" };
  for (const [k, v] of Object.entries(r.ml)) {
    if (v.err) { L.push("  " + lab[k] + ": " + v.err); continue; }
    for (const [ep, x] of Object.entries(v)) L.push("  " + lab[k] + " " + (ep === "webgpu" ? "GPU" : "CPU") + ": " + (x.err ? "error: " + x.err : f0(x.create) + " / " + f0(x.first) + " / " + f0(x.ms) + " (" + x.size + ")"));
  }
  L.push(""); L.push("Video: " + (r.video.err ? r.video.err : "códec " + r.video.codec + " · codifica " + r.video.encFps.toFixed(1) + " cuadros/s a 1080×1350" + (r.video.hw === "software" ? " (por software)" : "") + (r.video.note ? " · " + r.video.note : "") + (r.video.decFps ? " · decodifica " + r.video.decFps.toFixed(1) + " cuadros/s con lienzo" + (r.video.gpuFps ? ", " + r.video.gpuFps.toFixed(1) + " directo a la placa" : r.video.gpuErr ? " (directo: " + r.video.gpuErr + ")" : "") : "")));
  const rec = recommend(r); L.push(""); L.push("Recomendación: " + rec.text);
  return L.join("\n");
}

// elige la resolución de vista previa, el backend de cada modelo y qué profundidad conviene
export function recommend(r) {
  let bestL = 0; for (const k of LONG) { const g = r.gpu[k]; if (g && g.pelicula < 28) bestL = k; }
  const autoScale = Math.max(0.35, Math.min(1, (bestL || 400) / 1280));
  const prev = bestL ? "auto" : "fast";
  const ep = {}, ms = {};
  for (const [k, v] of Object.entries(r.ml)) {
    const g = v.webgpu, c = v.wasm, gOk = g && !g.err && g.ms, cOk = c && !c.err && c.ms;
    ep[k] = gOk && (!cOk || g.ms < c.ms * 0.9) ? "webgpu" : "wasm"; ms[k] = ep[k] === "webgpu" ? (gOk ? g.ms : null) : (cOk ? c.ms : null);
  }
  const t = [];
  t.push("vista previa " + (bestL ? "hasta " + bestL + " px de lado largo" : "rápida (la GPU es lenta)") + ".");
  const nm = { depthFast: "profundidad rápida", depth: "profundidad precisa", seg: "segmentación" };
  for (const k of Object.keys(ep)) if (ms[k]) t.push(nm[k] + " en " + (ep[k] === "webgpu" ? "GPU" : "CPU") + " (~" + Math.round(ms[k]) + " ms).");
  if (ms.depth && ms.depthFast && ms.depth > 400 && ms.depthFast < ms.depth * 0.6) t.push("Para video conviene la profundidad rápida.");
  if (r.video && r.video.encFps) t.push("Exportar: ~" + Math.round(Math.min(r.video.encFps, 1000 / Math.max(1, (r.gpu[1280] || {}).pelicula || 30))) + " cuadros/s con un look tipo película.");
  const sortGpu = r.gpu.sort540 != null && r.cpu.sort540 != null ? r.gpu.sort540 < r.cpu.sort540 : null;
  if (sortGpu != null) t.push("Pixel sorting en " + (sortGpu ? "GPU" : "CPU") + " (~" + f0(sortGpu ? r.gpu.sort540 : r.cpu.sort540) + " ms a 540×675).");
  const size = r.video && r.video.encFps && r.video.encFps < 14 ? 720 : 0, vread = r.video && r.video.gpuFps ? (r.video.gpuFps >= (r.video.decFps || 0) * 0.9 ? "gpu" : "canvas") : r.video && r.video.gpuErr ? "canvas" : null;
  if (size) t.push("Exportar video en Liviana (720): este codificador va a " + r.video.encFps.toFixed(0) + " cuadros/s en 1080.");
  if (!r.device.coi) t.push("Recargá la página para activar la IA multinúcleo.");
  return { autoScale, prev, ep, sortGpu, size, vread, text: t.join(" ") };
}
