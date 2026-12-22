// Turing Studio: estado, archivos, vista previa, interfaz y exportación.
import { $, clamp, deep, sleep, uid, toast, store, even, fmtS, fmtTime, stamp, now } from "./util.js";
import { DEFS, CATS, BLENDS, LOOKS, lookStack, newLayer, cloneLayer, layerName, normalizeLayer, whenOk, migrateV1Look, isGuideType, paramsOf } from "./catalog.js";
import { parseISF, isfDefaults } from "./isf.js";
import { ISF_EXAMPLES } from "./isfx.js";
import { Engine } from "./engine.js";
import { Renderer, isAnimated } from "./render.js";
import * as ML from "./ml.js";
import { readMeta, probeVideo, readFrames, readToGpu, pickReader, vread, setVread, VideoWriter, hasWebCodecs, seekEl, getMB, encHw } from "./media.js";
import { env as menv, FORMATS, cropRect, outSize, viewAt, toSrc, motionOf, analyze, analysisNeeded, analysisReady, drawMarker, trackA, trackAt, pathSmooth, toOut, hasTrack, trackCover, trackGrid, lockInfo } from "./motion.js";
import * as ED from "./editor.js";
import { oenv, realDets, chooseDets, pickMode, scanLeft, scanObjs } from "./objects.js";
import { cutMaskAt } from "./cutout.js";
import { sortPref } from "./gpusort.js";
import * as Z from "./zoom.js";
import { maxPhoto, whyNoWebGPU } from "./device.js";
import "./touchui.js";
import { fmtDate, fmtGps } from "./cpu.js";
import * as P from "./projects.js";
import { parseCube } from "./inks.js";
import { VALUES, BLOB_VALUES, mapKeys, setKey, dropKey, keyAt, KEY_TOL } from "./signals.js";
import { fixGroups, moveRow, blockLen, groupWith } from "./groups.js";
import { runBench, benchText, recommend } from "./bench.js";

export const VERSION = "3.2.0";
const STATE_KEY = "turing-studio-state-v2", LOOKS_KEY = "turing-studio-looks-v2";

// ---------- motor ----------
let E;
try { E = new Engine(); } catch (e) { document.body.innerHTML = '<p style="padding:24px 16px;font-family:monospace;color:#ece8dd">' + e.message + " Probá con Chrome actualizado.</p>"; throw e; }
E.canvas.className = "view"; $("stage").prepend(E.canvas);
const R = new Renderer(E), RT = new Renderer(E); // vista previa y miniaturas de looks
R.onAsync = () => { dirty = true; };
E.on("lost", () => toast("El teléfono se quedó sin memoria gráfica; recuperando…", 4000));
E.on("restored", () => { gpuJob = null; srcTex = null; srcKey = null; dirty = true; looksDirty = true; });

// ---------- estado ----------
const saved = store.get(STATE_KEY, null);
const G = Object.assign({ fmt: "4:5", size: 1080, fps: 30, prev: "auto", pdur: 6, ep: "auto", zres: "ask", bits: 8 }, saved && saved.G);
ML.settings.ep = G.ep; const setBits = () => { R.fmt = G.bits === 16 ? "rgba16f" : "rgba8"; }; setBits();
let stack = (saved && saved.stack ? saved.stack.map(normalizeLayer).filter(Boolean) : null) || lookStack("Tibio");
let lookName = saved ? saved.lookName || "" : "Tibio";
let userLooks = store.get(LOOKS_KEY, null);
if (!userLooks) { // migración de los looks guardados con la versión anterior
  userLooks = (store.get("turing-studio-looks-v1", []) || []).map(u => ({ name: u.name, stack: migrateV1Look(u.look) })).filter(u => u.stack.length);
  store.set(LOOKS_KEY, userLooks);
}
let persistT; function persist() { touch(); clearTimeout(persistT); persistT = setTimeout(() => store.set(STATE_KEY, { G, stack, lookName }), 300); }

// historial (deshacer / rehacer) de la pila de capas
const hist = [JSON.stringify(stack)]; let hpos = 0;
function commit() { const s = JSON.stringify(stack); if (s === hist[hpos]) return; hist.splice(hpos + 1); hist.push(s); if (hist.length > 80) hist.shift(); hpos = hist.length - 1; syncHist(); }
let commitT; function commitSoon() { clearTimeout(commitT); commitT = setTimeout(commit, 500); }
function restore(i) { hpos = i; stack = fixGroups(JSON.parse(hist[i]).map(normalizeLayer).filter(Boolean)); lookName = ""; persist(); changed(true); syncHist(); }
function syncHist() { $("undoBtn").disabled = hpos <= 0; $("redoBtn").disabled = hpos >= hist.length - 1; }
$("undoBtn").addEventListener("click", () => { if (hpos > 0) restore(hpos - 1); });
$("redoBtn").addEventListener("click", () => { if (hpos < hist.length - 1) restore(hpos + 1); });

// ---------- archivos ----------
const items = []; let cur = -1, mode = "edit"; // mode: edit | cam
const video = document.createElement("video"); video.muted = true; video.playsInline = true; video.setAttribute("playsinline", ""); video.preload = "auto";
// si la vista previa va lenta, el video puede llegar al final antes de que el bucle lo vuelva al inicio del tramo
video.addEventListener("ended", () => { const it = item(); if (!it || it.kind !== "vid" || busy || ED.editMode) return; video.currentTime = it.trim[0]; R.reset(); video.play().catch(() => { }); });
menv.video = video; menv.fps = G.fps; menv.fmt = G.fmt;
let srcTex = null, srcKey = null, dirty = true, looksDirty = true;
const item = () => mode === "cam" ? cam.item : (cur >= 0 ? items[cur] : null);
async function addFiles(list) {
  const pj = [...list].find(P.isProject); if (pj) return importProject(pj);
  const fl = [...list].filter(f => /^(image|video)\//.test(f.type) || /\.(jpe?g|png|webp|heic|avif|mp4|mov|webm|m4v)$/i.test(f.name));
  if (!fl.length) { toast("Elegí fotos o videos."); return; }
  const first = items.length;
  for (const f of fl) {
    const kind = f.type.startsWith("video") || /\.(mp4|mov|webm|m4v)$/i.test(f.name) ? "vid" : "img";
    items.push({ id: uid(), file: f, kind, name: f.name, crop: { x: 0.5, y: 0.5, zoom: 1 }, trim: [0, 1], meta: await readMeta(f, kind), thumb: null });
  }
  if (mode === "cam") stopCamera(); ensureProject();
  renderStrip(); await select(first);
  for (const it of items.slice(first)) if (!it.thumb && it.kind === "img") quickThumb(it);
}
// decodifica respetando la rotación EXIF; si el navegador no acepta las opciones (Firefox viejo), prueba sin ellas
async function decodeImage(file, opts = {}) {
  try { return await createImageBitmap(file, { imageOrientation: "from-image", ...opts }); } catch { }
  try { return await createImageBitmap(file, opts); } catch { }
  const url = URL.createObjectURL(file); try { const im = new Image(); im.src = url; await im.decode(); return await createImageBitmap(im); } finally { URL.revokeObjectURL(url); }
}
async function quickThumb(it) { // miniatura de la tira sin decodificar la foto entera
  try { const b = await decodeImage(it.file, { resizeWidth: 160, resizeQuality: "low" }), c = document.createElement("canvas"); c.width = c.height = 100;
    const s = Math.max(100 / b.width, 100 / b.height); c.getContext("2d").drawImage(b, (100 - b.width * s) / 2, (100 - b.height * s) / 2, b.width * s, b.height * s); b.close();
    it.thumb = c.toDataURL("image/jpeg", 0.7); renderStrip(); } catch { }
}
async function openItem(it) { // decodifica la foto o prepara el video
  if (!it.file) { const e = new Error("Falta el archivo original de “" + it.name + "”."); e.lost = true; throw e; }
  if (it.kind === "img") {
    if (!it.bitmap) {
      try { let b = await decodeImage(it.file);
        const top = Math.min(E.maxTex, maxPhoto()); // con poca memoria las fotos muy grandes (50 MP) se achican al abrir
        if (Math.max(b.width, b.height) > top) { const k = top / Math.max(b.width, b.height); const r = await createImageBitmap(b, { resizeWidth: Math.floor(b.width * k), resizeHeight: Math.floor(b.height * k), resizeQuality: "high" }); b.close(); b = r; }
        it.bitmap = b; }
      catch { throw new Error(/heic|heif/i.test(it.file.type + it.name) ? "Este navegador no abre fotos HEIC: configurá la cámara en JPEG o convertila." : "No se pudo abrir esa imagen."); }
    }
    it.w = it.bitmap.width; it.h = it.bitmap.height;
  } else {
    if (!it.info) {
      it.info = await probeVideo(it.file, video);
      it.url = it.info.url || URL.createObjectURL(it.file);
      it.w = it.info.w; it.h = it.info.h; it.dur = it.info.dur;
      if (!it.restored && it.trim[1] === 1 && it.trim[0] === 0) it.trim = [0, it.dur];
    }
    if (video.src !== it.url) { video.src = it.url; await new Promise((res, rej) => { video.onloadeddata = res; video.onerror = () => rej(new Error("No se pudo reproducir ese video.")); }); }
    // el elemento <video> puede reportar otro tamaño (rotación): manda el que se va a subir a la GPU
    if (video.videoWidth) { it.w = video.videoWidth; it.h = video.videoHeight; }
    await seekEl(video, Math.min(it.trim[0] + 0.03, it.dur - 0.01));
  }
}
async function select(i) {
  if (i < 0 || i >= items.length) return;
  const prev = items[cur]; if (prev && prev !== items[i] && prev.bitmap && !busy) { prev.bitmap.close(); prev.bitmap = null; }
  const it = items[i]; cur = -1; video.pause();
  try { await openItem(it); } catch (e) { if (e.lost) askLost(it, i); else toast(e.message, 5000); renderStrip(); return; }
  cur = i; touch(); srcKey = null; R.reset(); photoT0 = now(); Z.fit();
  if (!it.thumb) makeThumb(it);
  $("empty").hidden = true; $("expBtn").disabled = false;
  $("sub").textContent = (it.kind === "img" ? "Foto" : "Video") + " · " + (i + 1) + " de " + items.length + " · " + it.w + "×" + it.h + (it.kind === "vid" ? " · " + fmtS(it.dur) : "");
  if (it.kind === "vid") { video.playbackRate = Math.min(16, motionOf(it).speed); video.play().catch(() => { }); }
  hint("Mantené apretado para ver el original"); syncUI(); dirty = true; looksDirty = true; renderStrip();
}
function makeThumb(it) {
  const c = document.createElement("canvas"); c.width = c.height = 100; const x = c.getContext("2d"), src = it.kind === "img" ? it.bitmap : video, s = Math.max(100 / it.w, 100 / it.h);
  try { x.drawImage(src, (100 - it.w * s) / 2, (100 - it.h * s) / 2, it.w * s, it.h * s); it.thumb = c.toDataURL("image/jpeg", 0.7); } catch { }
}
function renderStrip() {
  const s = $("strip"); s.hidden = items.length < 2 || mode === "cam"; s.innerHTML = "";
  items.forEach((it, i) => { const b = document.createElement("button"); b.className = "thumb"; b.setAttribute("aria-current", String(i === cur)); b.setAttribute("aria-label", it.name);
    if (it.thumb) b.style.backgroundImage = `url(${it.thumb})`; if (!it.file) { b.innerHTML = "<i>falta</i>"; b.style.opacity = 0.55; } else if (it.kind === "vid") b.innerHTML = "<i>▶</i>"; b.addEventListener("click", () => select(i)); s.appendChild(b); });
  const add = document.createElement("button"); add.className = "thumb add"; add.textContent = "+"; add.setAttribute("aria-label", "Agregar"); add.addEventListener("click", () => $("files").click()); s.appendChild(add);
  $("applyAll").hidden = items.length < 2;
}
["openBtn", "emptyOpen"].forEach(id => $(id).addEventListener("click", () => $("files").click()));
$("files").addEventListener("change", e => { const f = e.target.files; if (f && f.length) addFiles(f); e.target.value = ""; });

// ---------- vista previa ----------
sortPref.gpu = store.get("turing-studio-device-v1", {}).sortGpu ?? null;
let busy = false, rendering = false, showOrig = false, autoScale = store.get("turing-studio-device-v1", {}).autoScale || 1, emaMs = 0, lastScaleChange = 0;
let lastLoadFrame = 0, photoPlay = true, photoT0 = now(), viewGuide = null, lastVidT = -1, frameCount = 0;
const hasAnim = () => stack.some(isAnimated);
function previewDims(it) {
  const [W, H] = outSize(it, G.fmt, G.size), st = $("stage"), dpr = Math.min(2, devicePixelRatio || 1), screenLong = Math.max(st.clientWidth, st.clientHeight) * dpr;
  const q = G.prev, zr = Z.view.res, base = Math.min(1280 * zr, screenLong * zr); // al ampliar con el zoom se dibuja con más píxeles
  const lim = q === "fast" ? Math.min(480, base * 0.55) : q === "max" ? Math.max(W, H) : q === "normal" ? base : Math.max(240, base * autoScale);
  const k = Math.min(1, lim / Math.max(W, H)); return [even(W * k), even(H * k)];
}
function uploadSource(it) {
  if (it.kind === "img") { if (srcKey !== it.id || !srcTex) { srcTex = E.sourceTex(srcTex, it.w, it.h); E.upload(srcTex, it.bitmap); srcKey = it.id; } return; }
  const v = it.kind === "cam" ? cam.video : video;
  if (!v.videoWidth) return;
  // la cámara puede cambiar de tamaño u orientación después de arrancar (al girar el teléfono): el encuadre usa las medidas reales
  if (it.kind === "cam" && (it.w !== v.videoWidth || it.h !== v.videoHeight)) { it.w = v.videoWidth; it.h = v.videoHeight; R.reset(); $("sub").textContent = "Cámara en vivo · " + it.w + "×" + it.h; }
  srcTex = E.sourceTex(srcTex, v.videoWidth, v.videoHeight); E.upload(srcTex, v); srcKey = it.id + ":" + v.currentTime;
}
function frameInfo(it) {
  if (it.kind === "vid") { const m = motionOf(it), tS = video.currentTime; return { t: Math.max(0, (tS - it.trim[0]) / m.speed), tSrc: tS - it.trim[0], srcT: tS, frame: Math.round((tS - it.trim[0]) * G.fps), animating: true }; }
  if (it.kind === "cam") { const t = (now() - cam.t0) / 1000; return { t, tSrc: t, srcT: 0, frame: Math.floor(t * 30), animating: true }; }
  const anim = hasAnim() && photoPlay, t = anim ? (now() - photoT0) / 1000 : photoStop;
  return { t, tSrc: 0, srcT: 0, frame: anim ? Math.floor(t * G.fps) : 0, animating: anim };
}
// datos para las señales: tiempo de los keyframes (el del video original, así recortar no los corre), avance y punto trackeado
function sigInfo(it, v, srcT, t, W, H) {
  const vid = it.kind === "vid", a = vid ? trackA(it) : null, len = vid ? it.trim[1] - it.trim[0] : G.pdur;
  return { kt: vid ? srcT : it.kind === "img" ? t % G.pdur : t, prog: it.kind === "cam" ? null : clamp(vid ? (srcT - it.trim[0]) / Math.max(0.01, len) : t % G.pdur / G.pdur, 0, 1),
    point: () => { if (!a) return null; const q = trackAt(a, srcT, pathSmooth(motionOf(it))); if (!q) return null; const o = toOut(v, W, H, q); return { x: clamp(o.x / W, 0, 1), y: clamp(o.y / H, 0, 1) }; } };
}
const keyTime = () => { const it = item(); return !it || it.kind === "cam" ? 0 : it.kind === "vid" ? video.currentTime : (photoPlay && hasAnim() ? (now() - photoT0) / 1000 : photoStop) % G.pdur; };
let photoStop = 0, gpuJob = null, gpuMs = 0;
async function loop() {
  requestAnimationFrame(loop);
  const it = item(); if (!it || busy || rendering || E.lost) return;
  // si la placa todavía no terminó el cuadro anterior no se le manda otro: en teléfonos lentos se acumulaban y todo respondía tarde
  if (gpuJob) { const s = E.gl.clientWaitSync(gpuJob.f, 0, 0); if (s === E.gl.TIMEOUT_EXPIRED && now() - gpuJob.t < 3000) return; gpuMs = gpuMs ? gpuMs * 0.7 + (now() - gpuJob.t) * 0.3 : now() - gpuJob.t; E.gl.deleteSync(gpuJob.f); gpuJob = null; }
  if (ED.editMode) { if (it.kind === "vid" || ED.editMode === "cut") ED.editLoop(it); return; } // el editor dibuja en su propio lienzo
  let need = dirty;
  if (it.kind === "vid") {
    const tt = video.currentTime;
    if (!video.paused && tt >= it.trim[1] - 0.02) { video.currentTime = it.trim[0]; R.reset(); }
    if (tt !== lastVidT) { need = true; lastVidT = tt; }
    syncPos(); syncFsSeek();
  } else if (it.kind === "cam" || (hasAnim() && photoPlay)) need = true;
  if (!need) return;
  if (ML.loadingNow() && now() - lastLoadFrame < 500) return; lastLoadFrame = now(); // mientras un modelo se prepara en la GPU, la vista previa baja a ~2 cuadros por segundo
  dirty = false; rendering = true;
  const t0 = now();
  try {
    uploadSource(it);
    if (!srcTex) { dirty = true; return; }
    const [W, H] = previewDims(it), fi = frameInfo(it), v = it.kind === "cam" ? camView(it) : viewAt(it, fi.srcT, G.fmt, G.fps);
    const tex = await R.render({ srcTex, srcW: srcTex.w, srcH: srcTex.h, view: v, mirror: it.kind === "cam" && cam.facing === "user", W, H, stack, t: fi.t, tSrc: fi.tSrc, frame: fi.frame, fps: G.fps,
      animating: fi.animating, ...sigInfo(it, v, fi.srcT, fi.t, W, H), sync: false, isVideo: it.kind === "vid", live: it.kind === "cam", still: it.kind === "img", srcKey: it.id, mapSrc: it.kind === "cam" ? null : it.id, mapT: fi.srcT, cutMask: t => cutMaskAt(it, t), cutRev: it.cut ? it.cut.rev : 0, frameKey: it.id + ":" + fi.frame + ":" + (it.kind === "img" ? 0 : srcKey),
      meta: it.meta, viewGuide, bypass: showOrig, pickDets: pickFn(it, fi.srcT), post: it.kind === "vid" ? (x, w, h) => drawMarker(x, w, h, it, v, fi.srcT, G.fps, markerColor()) : null });
    E.present(tex); gpuJob = { f: E.gl.fenceSync(E.gl.SYNC_GPU_COMMANDS_COMPLETE, 0), t: t0 }; E.gl.flush();
    if (cam.rec) cam.recDraw();
    frameCount++;
  } catch (e) { console.error(e); toast("Error al dibujar: " + (e.message || e), 5000); }
  finally { rendering = false; }
  const dt = now() - t0; emaMs = emaMs ? emaMs * 0.85 + dt * 0.15 : dt; adaptQuality(it);
  if (frameCount % 10 === 0 || it.kind === "img") updateStat();
  if (looksDirty && activeTab === "looks") { looksDirty = false; setTimeout(renderLookThumbs, 60); }
}
requestAnimationFrame(loop);
// calidad automática: si un cuadro tarda mucho, baja la resolución de la vista previa; si sobra, la sube
function adaptQuality(it) {
  if (G.prev !== "auto") return; const moving = it.kind !== "img" || hasAnim(); if (!moving) return;
  const t = now(); if (t - lastScaleChange < 1200) return;
  const ms = Math.max(emaMs, gpuMs); // lo que tarda de verdad, contando la placa
  if (ms > 55 && autoScale > 0.35) { autoScale = Math.max(0.35, autoScale * 0.8); lastScaleChange = t; }
  else if (ms < 22 && autoScale < 1) { autoScale = Math.min(1, autoScale * 1.15); lastScaleChange = t; }
}
function updateStat() {
  const it = item(); if (!it) { $("stat").textContent = ""; return; }
  const [W, H] = previewDims(it); $("stat").innerHTML = W + "×" + H + " · " + Math.round(Math.max(emaMs, gpuMs)) + " ms" + (self.crossOriginIsolated ? "" : "");
  if (activeTab === "layers" && !selId) refreshLayerTimes();
  if (activeTab === "layers" && selId) refreshEditorStatus(); // cuántos mapas de IA hay guardados
}
const markerColor = () => { const h = stack.find(l => l.type === "hud" && l.on); return h ? h.p.col : "amber"; };
function changed(rebuild) { persist(); dirty = true; looksDirty = true; if (rebuild) { buildLayers(); } syncUI(); }

// ---------- interacción con la imagen: mantener = original; arrastrar = encuadre; tocar = play o elegir punto/color ----------
let ptr = null, picking = false;
const stageEl = $("stage");
const pts = new Map(); // dedos o punteros apoyados en la imagen (para pellizcar)
stageEl.addEventListener("pointerdown", e => { const it = item(); if (!it || e.target.closest(".empty,.camui,.stagebar,.zoomctl,.fsseek,button")) return;
  if (ED.editMode) { ED.edDown(e); return; }
  if (e.isPrimary) { pts.clear(); Z.pinchEnd(); } // el primer dedo: si quedó algún puntero colgado (se perdió su pointerup), se descarta
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); try { stageEl.setPointerCapture(e.pointerId); } catch {}
  if (pts.size === 2) { // pellizco: se cancela mantener apretado y arrastrar
    if (ptr) { clearTimeout(ptr.t); ptr.moved = true; }
    if (showOrig) { showOrig = false; $("badge").hidden = true; dirty = true; }
    Z.pinchStart([...pts.values()]); return; }
  if (pts.size > 2) return;
  ptr = { x: e.clientX, y: e.clientY, moved: false, t: setTimeout(() => { if (ptr && !ptr.moved && !picking) { showOrig = true; $("badge").hidden = false; dirty = true; } }, 200) }; });
stageEl.addEventListener("pointermove", e => {
  if (ED.editMode) { ED.edMove(e); return; }
  if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (Z.view.pinching) { if (pts.size >= 2) Z.pinchMove([...pts.values()].slice(0, 2)); return; }
  const it = item(); if (!ptr || !it || picking || it.kind === "cam") return; const dx = e.clientX - ptr.x, dy = e.clientY - ptr.y;
  if (!ptr.moved && Math.hypot(dx, dy) < 6) return; ptr.moved = true; clearTimeout(ptr.t);
  if (Z.zoomed()) { Z.panBy(e.clientX - ptr.x, e.clientY - ptr.y); ptr.x = e.clientX; ptr.y = e.clientY; return; } // con zoom, arrastrar recorre la vista
  const r = cropRect(it, G.fmt), k = Math.min(E.canvas.clientWidth / E.canvas.width, E.canvas.clientHeight / E.canvas.height) * E.canvas.width / r.sw;
  const fx = it.w - r.sw, fy = it.h - r.sh;
  if (fx > 0.5) it.crop.x = clamp(it.crop.x - dx / k / fx, 0, 1); if (fy > 0.5) it.crop.y = clamp(it.crop.y - dy / k / fy, 0, 1);
  ptr.x = e.clientX; ptr.y = e.clientY; dirty = true;
});
["pointerup", "pointercancel"].forEach(n => stageEl.addEventListener(n, e => {
  if (ED.editMode) { ED.edUp(e, n === "pointerup"); return; }
  const wasPinch = Z.view.pinching; pts.delete(e.pointerId);
  if (wasPinch) { if (pts.size < 2) { Z.pinchEnd(); ptr = null; } return; } // el dedo que queda no mueve nada hasta que se levante
  if (!ptr) return; clearTimeout(ptr.t); const it = item();
  if (picking && n === "pointerup" && !ptr.moved && it) { ptr = null; showOrig = false; $("badge").hidden = true; pickAt(e); return; }
  if (!ptr.moved && !showOrig && it && fsOn) document.body.classList.toggle("nui");
  else if (!ptr.moved && !showOrig && it && it.kind === "vid") togglePlay();
  else if (!ptr.moved && !showOrig && it && it.kind === "img" && hasAnim()) { photoPlay = !photoPlay; photoT0 = now(); photoStop = 0; syncUI(); }
  if (showOrig) { showOrig = false; $("badge").hidden = true; dirty = true; } if (ptr.moved) looksDirty = true; ptr = null; }));
// ruedita (o pellizco del trackpad): zoom alrededor del cursor
stageEl.addEventListener("wheel", e => {
  if (ED.editMode || !item() || e.target.closest(".empty,.camui")) return; e.preventDefault();
  const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
  Z.zoomAt(Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0018)), e.clientX, e.clientY);
}, { passive: false });
Z.view.auto = G.zres === "auto"; Z.initZoom({ stage: stageEl, canvas: E.canvas, zin: $("zIn"), zout: $("zOut"), fit: $("zFit"), label: $("zLabel"), res: $("zRes"), onRes: () => { dirty = true; } });
// ---------- pantalla completa: la imagen ocupa todo, un toque la limpia de controles y otro los trae de vuelta ----------
let fsOn = false;
const de = document.documentElement;
function fsEnter() {
  if (fsOn || ED.editMode || !item()) return; fsOn = true;
  document.body.classList.add("fs"); document.body.classList.remove("nui"); $("fsBtn").textContent = "✕"; $("fsBtn").title = "Salir de pantalla completa (Esc o F)";
  $("fsRot").hidden = !(screen.orientation && screen.orientation.lock); Z.fit(); history.pushState({ fs: 1 }, "");
  try { const r = (de.requestFullscreen || de.webkitRequestFullscreen || (() => null)).call(de, { navigationUI: "hide" }); if (r && r.catch) r.catch(() => { }); } catch { }
  hint("Tocá la imagen para ocultar o mostrar los controles", 3500); dirty = true; syncUI(); wake();
}
function fsExit() {
  if (!fsOn) return; fsOn = false;
  document.body.classList.remove("fs", "nui"); $("fsBtn").textContent = "⛶"; $("fsBtn").title = "Pantalla completa (F)";
  try { if (document.fullscreenElement) document.exitFullscreen().catch(() => { }); else if (document.webkitFullscreenElement) document.webkitExitFullscreen(); } catch { }
  try { screen.orientation && screen.orientation.unlock && screen.orientation.unlock(); } catch { }
  if (wl && !busy) { wl.release().catch(() => { }); wl = null; }
  Z.fit(); dirty = true; syncUI();
}
const fsLeave = () => { if (history.state && history.state.fs) history.back(); else fsExit(); }; // el botón Atrás del teléfono también sale
$("fsBtn").addEventListener("click", () => fsOn ? fsLeave() : fsEnter());
window.addEventListener("popstate", () => { if (fsOn && !(history.state && history.state.fs)) fsExit(); });
document.addEventListener("fullscreenchange", () => { if (fsOn && !document.fullscreenElement) fsLeave(); });
document.addEventListener("webkitfullscreenchange", () => { if (fsOn && !document.webkitFullscreenElement) fsLeave(); });
$("fsRot").addEventListener("click", async () => { try { await screen.orientation.lock(screen.orientation.type.startsWith("landscape") ? "portrait" : "landscape"); } catch { toast("Este navegador no deja girar desde acá: girá el teléfono.", 3500); } });
new ResizeObserver(() => { dirty = true; }).observe(stageEl); // girar el teléfono o cambiar el tamaño de la ventana: se vuelve a dibujar al tamaño nuevo
$("fsSeek").addEventListener("input", e => { const it = item(); if (!it || it.kind !== "vid") return; video.pause(); video.currentTime = +e.target.value * it.dur; paintRange(e.target); $("fsTime").textContent = fmtS(video.currentTime); R.reset(); syncUI(); });
function syncFsSeek() { const it = item(); if (!fsOn || !it || it.kind !== "vid" || document.activeElement === $("fsSeek")) return; $("fsSeek").value = video.currentTime / it.dur; paintRange($("fsSeek")); $("fsTime").textContent = fmtS(video.currentTime); }
function hint(txt, ms = 3000) { const h = $("hint"); h.textContent = txt; h.classList.remove("off"); clearTimeout(hint.t); if (ms) hint.t = setTimeout(() => h.classList.add("off"), ms); }
// coordenadas del toque en la imagen (salida) y en el original
function tapCoords(e) {
  const c = E.canvas, r = c.getBoundingClientRect(), s = Math.min(r.width / c.width, r.height / c.height);
  const ox = (e.clientX - r.left - (r.width - c.width * s) / 2) / s, oy = (e.clientY - r.top - (r.height - c.height * s) / 2) / s;
  return ox < 0 || oy < 0 || ox > c.width || oy > c.height ? null : { x: ox, y: oy, W: c.width, H: c.height };
}
async function pickAt(e) {
  const kind = picking; picking = false; $("hint").classList.add("off"); const it = item(), p = tapCoords(e); if (!it || !p) { syncUI(); return; }
  if (kind && kind.type === "color") { // color del original en ese punto (antes de las capas)
    const c = document.createElement("canvas"); c.width = c.height = 5; const x = c.getContext("2d", { willReadFrequently: true });
    const v = it.kind === "cam" ? camView(it) : viewAt(it, frameInfo(it).srcT, G.fmt, G.fps), s = toSrc(v, p.W, p.H, p);
    x.drawImage(it.kind === "img" ? it.bitmap : (it.kind === "cam" ? cam.video : video), s.x - 2, s.y - 2, 5, 5, 0, 0, 5, 5);
    const d = x.getImageData(0, 0, 5, 5).data; let r = 0, g = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    const [h, sat] = rgbHsv(r / 25 / 255, g / 25 / 255, b / 25 / 255), L = stack.find(l => l.id === kind.id);
    if (L) { L.p[kind.k] = Math.round(h); if ("smin" in L.p) L.p.smin = +Math.max(0.12, sat * 0.6).toFixed(2); commit(); changed(); openEditor(L.id); }
    toast(sat < 0.12 ? "Ese color es casi gris: va a costar seguirlo." : "Color tomado: " + Math.round(h) + "°", 2500); return;
  }
}
function rgbHsv(r, g, b) { const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; let h = 0; if (d > 1e-6) { h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; if (h < 0) h += 360; } return [h, mx ? d / mx : 0, mx]; }
function togglePlay() { const it = item(); if (!it) return; if (it.kind === "vid") { if (video.paused) video.play().catch(() => { }); else video.pause(); } else { photoPlay = !photoPlay; photoT0 = now(); photoStop = 0; dirty = true; } syncUI(); }
$("playBtn").addEventListener("click", togglePlay);
$("qualBtn").addEventListener("click", () => { const order = ["auto", "fast", "normal", "max"]; G.prev = order[(order.indexOf(G.prev) + 1) % order.length]; persist(); dirty = true; syncUI(); toast("Vista previa: " + QUAL[G.prev], 1500); });
const QUAL = { auto: "auto", fast: "rápida", normal: "normal", max: "máxima" };

// ---------- estado de la IA ----------
const mlSpans = {};
ML.events.on("status", (key, s) => {
  let el = mlSpans[key]; if (!el) { el = document.createElement("span"); $("mlstat").appendChild(el); mlSpans[key] = el; }
  const ep = s.ep === "webgpu" ? "GPU" : "CPU", lab = s.label[0].toUpperCase() + s.label.slice(1);
  el.className = s.state === "error" ? "err" : ""; el.hidden = false; clearTimeout(el.t);
  el.textContent = s.state === "downloading" ? lab + " · bajando " + Math.round((s.progress || 0) * 100) + "%" : s.state === "preparing" ? lab + " · preparando en " + ep + "…" + (s.secs ? " " + s.secs + " s" : "") + (s.note ? " (" + s.note + ")" : " (la primera vez tarda)")
    : s.state === "ready" ? lab + " · lista · " + Math.round(s.ms) + " ms · " + ep : s.state === "error" ? lab + " · error: " + s.err : lab + (s.note ? " · " + s.note : "");
  if (s.state === "ready") el.t = setTimeout(() => el.hidden = true, 3500);
  if (s.state === "ready" || s.state === "error") { dirty = true; if (selId) refreshEditorStatus(); }
});

// ---------- looks ----------
function allLooks() { return [...LOOKS.map(([n]) => ({ name: n, builtin: true, get: () => lookStack(n) })), ...userLooks.map(u => ({ name: u.name, builtin: false, get: () => u.stack.map(l => normalizeLayer(deep(l))).filter(Boolean) }))]; }
function applyLook(lk) { stack = lk.get(); lookName = lk.name; selId = null; commit(); changed(true); toast("Look: " + lk.name, 1200); }
function buildLooks() {
  const g = $("looks"); g.innerHTML = "";
  for (const lk of allLooks()) {
    const b = document.createElement("button"); b.className = "look"; b.dataset.name = lk.name; b.setAttribute("aria-pressed", String(lk.name === lookName));
    const c = document.createElement("canvas"); c.width = 96; c.height = 120; b.appendChild(c);
    const s = document.createElement("span"); s.textContent = lk.name; b.appendChild(s);
    if (!lk.builtin) { const d = document.createElement("button"); d.className = "del"; d.textContent = "✕"; d.setAttribute("aria-label", "Borrar look " + lk.name);
      d.addEventListener("click", ev => { ev.stopPropagation(); userLooks = userLooks.filter(u => u.name !== lk.name); store.set(LOOKS_KEY, userLooks); buildLooks(); }); b.appendChild(d); }
    b.addEventListener("click", () => applyLook(lk)); g.appendChild(b);
  }
  looksDirty = true;
}
// miniaturas: cada look sobre el cuadro actual (sin las capas de IA, que bajarían modelos)
async function renderLookThumbs() {
  const it = item(); if (!it || busy || rendering || !srcTex) return;
  const cards = [...$("looks").querySelectorAll(".look")], lks = allLooks(), tmp = { ...it, crop: { ...it.crop }, motion: null };
  const v = viewAt(tmp, 0, "4:5", G.fps);
  for (let i = 0; i < cards.length; i++) {
    const lk = lks[i]; if (!lk) continue; const st = lk.get().filter(l => DEFS[l.type].kind !== "ml");
    for (const l of st) if (l.type === "hud") l.p.size *= 1.8;
    rendering = true;
    try { const tex = await RT.render({ srcTex, srcW: srcTex.w, srcH: srcTex.h, view: v, W: 96, H: 120, stack: st, t: 0, frame: 0, fps: 30, animating: false, sync: false, still: true, srcKey: srcKey + ":" + lk.name, frameKey: "thumb", meta: it.meta });
      const px = E.read(tex), cv = cards[i].querySelector("canvas"); cv.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(px), 96, 120), 0, 0); }
    catch (e) { console.warn(e); } finally { rendering = false; }
    await sleep(0);
  }
  RT.clearCache();
}
$("saveLook").addEventListener("click", () => {
  const name = (prompt("Nombre del look:", lookName && !LOOKS.some(l => l[0] === lookName) ? lookName : "Mi look") || "").trim(); if (!name) return;
  userLooks = userLooks.filter(u => u.name !== name); userLooks.push({ name, stack: deep(stack) }); store.set(LOOKS_KEY, userLooks); lookName = name; persist(); buildLooks(); toast("Look guardado: " + name);
});
$("shareLooks").addEventListener("click", async () => {
  if (!userLooks.length) { toast("Todavía no guardaste looks."); return; }
  const f = new File([JSON.stringify({ turingStudio: 2, looks: userLooks }, null, 1)], "turing-looks-" + stamp() + ".json", { type: "application/json" });
  if (navigator.canShare && navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === "AbortError") return; } }
  download(f);
});
$("importLooks").addEventListener("click", () => $("looksFile").click());
$("looksFile").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try { const j = JSON.parse(await f.text()), list = (j.looks || []).map(u => ({ name: u.name, stack: (u.stack || migrateV1Look(u.look)).map(normalizeLayer).filter(Boolean) })).filter(u => u.name && u.stack.length);
    for (const u of list) { userLooks = userLooks.filter(x => x.name !== u.name); userLooks.push(u); }
    store.set(LOOKS_KEY, userLooks); buildLooks(); toast(list.length + " looks importados."); }
  catch { toast("Ese archivo no tiene looks de Turing Studio."); }
});

// ---------- lista de capas ----------
let selId = null, catalogOpen = false;
const idx = id => stack.findIndex(l => l.id === id);
const guidesBefore = i => stack.slice(0, i).filter(l => l.out === "guide");
const esc = s => String(s).replace(/[&<>"]/g, c => "&#" + c.charCodeAt(0) + ";");
function layerSummary(L) {
  const parts = [];
  if (L.out === "guide") parts.push('<span class="g">guía</span>');
  const nameOf = id => { const g = stack.find(x => x.id === id); return g ? esc(layerName(g)) : "—"; };
  if (L.type === "group") { const n = blockLen(stack, idx(L.id)) - 1; parts.push(n + (n === 1 ? " capa" : " capas")); }
  if (L.inp && L.inp !== "prev" && !(L.inp === "orig" && DEFS[L.type].kind === "ml")) parts.push("lee " + (L.inp === "orig" ? "el original" : L.inp === "fb" ? "el cuadro anterior" : nameOf(L.inp)));
  const m = L.mask || {}; if (m.src && m.src !== "none") { const g = stack.find(x => x.id === m.src); parts.push("máscara: " + (m.src === "luma" ? "luz" : g ? esc(layerName(g)) : "—")); }
  if (L.p.g) { const g = stack.find(x => x.id === L.p.g); if (g) parts.push("usa " + esc(layerName(g))); }
  if (L.out !== "guide" && L.blend !== "normal") parts.push((BLENDS.find(b => b[0] === L.blend) || ["", ""])[1].toLowerCase());
  if (L.out !== "guide" && L.op < 1) parts.push(Math.round(L.op * 100) + "%");
  const na = Object.keys(L.anim || {}).length; if (na) parts.push("∿ " + na);
  if (!parts.length) parts.push(DEFS[L.type].desc || "");
  return parts.join(" · ");
}
function buildLayers() {
  const list = $("layerList"); list.innerHTML = "";
  if (!stack.length) { const p = document.createElement("p"); p.className = "note"; p.textContent = "Sin capas: la imagen sale tal cual. Agregá una abajo o elegí un look."; list.appendChild(p); }
  stack.forEach((L, i) => {
    const r = document.createElement("div"); r.className = "lrow" + (L.type === "group" ? " grp" : L.grp ? " in" : "") + (L.on ? "" : " off") + (L.out === "guide" ? " guide" : "") + (L.id === selId ? " sel" : ""); r.dataset.id = L.id;
    r.innerHTML = `<span class="handle" aria-label="Arrastrar para reordenar">≡</span><button class="eye" aria-label="Mostrar u ocultar">${L.on ? "●" : "○"}</button>
      <button class="lmain"><b></b><small>${layerSummary(L)}</small></button><span class="ms"></span>
      <button class="mv dup" aria-label="Duplicar" title="Duplicar">⧉</button><button class="mv up" aria-label="Subir">▲</button><button class="mv dn" aria-label="Bajar">▼</button>`;
    r.querySelector("b").textContent = layerName(L);
    r.querySelector(".eye").addEventListener("click", () => { L.on = !L.on; commit(); changed(true); });
    r.querySelector(".lmain").addEventListener("click", () => openEditor(L.id));
    r.querySelector(".dup").addEventListener("click", () => dupLayer(L, false));
    r.querySelector(".up").addEventListener("click", () => moveLayer(i, i - 1));
    r.querySelector(".dn").addEventListener("click", () => moveLayer(i, i + 1));
    dragHandle(r.querySelector(".handle"), r, i);
    list.appendChild(r);
  });
  refreshLayerTimes();
}
function refreshLayerTimes() {
  for (const r of $("layerList").querySelectorAll(".lrow")) { const ms = R.times[r.dataset.id], el = r.querySelector(".ms");
    if (el) { el.textContent = ms != null && ms >= 1 ? Math.round(ms) + " ms" : ""; el.classList.toggle("slow", ms > 30); } }
}
// copia la capa (con sus parámetros, animaciones, mezcla y máscara) justo debajo; la copia arranca con el mismo efecto
function dupLayer(L, open = true) {
  const at = idx(L.id), n = blockLen(stack, at); let c;
  if (L.type === "group") { // el grupo entero, con las referencias internas apuntando a las copias
    const src = stack.slice(at, at + n), cp = src.map(cloneLayer); let j = JSON.stringify(cp); src.forEach((q, k) => { j = j.split(q.id).join(cp[k].id); }); const bl = JSON.parse(j); bl.slice(1).forEach((q, k) => q.name = src[k + 1].name); stack.splice(at + n, 0, ...bl); c = bl[0];
  } else { c = cloneLayer(L); stack.splice(at + 1, 0, c); }
  commit(); changed(true); if (open) openEditor(c.id); toast("Capa duplicada: " + layerName(c), 1400); }
function moveLayer(a, b) { if (!moveRow(stack, a, b)) return; fixGuideRefs(); commit(); changed(true); }
// si una capa queda arriba de la guía que usaba, la referencia ya no vale
function fixGuideRefs() { stack.forEach((L, i) => { const ok = new Set(guidesBefore(i).map(g => g.id)); if (L.p.g && !ok.has(L.p.g)) L.p.g = ""; if (L.p.g2 && !ok.has(L.p.g2)) L.p.g2 = ""; if (L.mask && L.mask.src !== "none" && L.mask.src !== "luma" && !ok.has(L.mask.src)) L.mask.src = "none";
  if (L.inp && !["prev", "orig", "fb"].includes(L.inp) && !stack.slice(0, i).some(x => x.id === L.inp)) L.inp = "prev";
  for (const k in L.anim || {}) { const a = L.anim[k]; if (!a || !a.src) continue; const [t, id] = (a.of || "").split(":"), up = x => stack.slice(0, i).some(q => q.id === x);
    if ((a.src === "map" && !ok.has(a.id)) || (a.src === "val" && ((t === "avg" && !ok.has(id)) || (t === "blob" && !up(id)) || (t === "mac" && L.grp !== id)))) delete L.anim[k]; } }); }
function dragHandle(h, row, i) {
  h.addEventListener("pointerdown", e => {
    e.preventDefault(); h.setPointerCapture(e.pointerId); row.classList.add("dragging"); let to = i;
    const rows = [...$("layerList").querySelectorAll(".lrow")];
    const move = ev => { const y = ev.clientY; to = rows.length - 1; for (let k = 0; k < rows.length; k++) { const rc = rows[k].getBoundingClientRect(); if (y < rc.top + rc.height / 2) { to = k; break; } }
      rows.forEach((r, k) => r.style.borderTopColor = k === to && to !== i ? "var(--accent)" : ""); };
    const up = () => { h.removeEventListener("pointermove", move); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up); row.classList.remove("dragging");
      rows.forEach(r => r.style.borderTopColor = ""); if (to > i) to--; moveLayer(i, to); };
    h.addEventListener("pointermove", move); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
  });
}
$("addLayer").addEventListener("click", () => openCatalog());

// ---------- catálogo ----------
function openCatalog() {
  catalogOpen = true; selId = null; const c = $("catalog"); c.innerHTML = "";
  const head = document.createElement("div"); head.className = "edhead"; head.innerHTML = '<button class="act ghost" id="catBack">← Capas</button><b style="font-weight:500">Agregar capa</b>'; c.appendChild(head);
  head.querySelector("#catBack").addEventListener("click", closeEditor);
  for (const [cat, label] of CATS) {
    const s = document.createElement("div"); s.className = "sec"; s.textContent = label; c.appendChild(s);
    const g = document.createElement("div"); g.className = "catgrid"; c.appendChild(g);
    for (const [type, d] of Object.entries(DEFS)) { if (d.cat !== cat) continue;
      const b = document.createElement("button"); b.className = "catitem" + (d.guide ? " guide" : ""); b.innerHTML = "<b></b><small></small>";
      b.querySelector("b").textContent = d.name; b.querySelector("small").textContent = d.desc + (d.video ? "" : "") + (d.kind === "ml" ? " · IA" : "");
      b.addEventListener("click", () => { const L = newLayer(type); const at = selIdBefore != null && idx(selIdBefore) >= 0 ? idx(selIdBefore) + 1 : isGuideType(type) ? 0 : stack.length; /* las guías van arriba: las usan las capas de abajo */ const before = stack[(at < 0 ? stack.length : at) - 1]; if (before && selIdBefore != null) { if (before.type === "group") L.grp = before.id; else if (before.grp) L.grp = before.grp; } stack.splice(at < 0 ? stack.length : at, 0, L); fixGroups(stack); commit(); changed(true); openEditor(L.id); });
      g.appendChild(b); }
  }
  const n = document.createElement("p"); n.className = "note"; n.innerHTML = "Las <em>guías</em> calculan un mapa (distancia, movimiento, personas, luz o color, bordes, degradado) que no se ve: lo usan las capas de abajo como máscara, para ordenar píxeles o para detectar manchas. Cualquier capa (por ejemplo un glitch) también puede pasar a ser guía."; c.appendChild(n);
  $("layerListBox").hidden = true; $("layerEditor").hidden = true; c.hidden = false; $("panel-layers").scrollTop = 0;
}
let selIdBefore = null;
// ---------- shader ISF: ejemplos, abrir un .fs, editar el código y ver errores ----------
function isfBlock(L, ed, guides) {
  const info = parseISF(L.p.code);
  const note = document.createElement("p"); note.className = "note"; note.textContent = info.ok ? (info.desc || "Shader sin descripción.") + (info.credit ? " · " + info.credit : "") : ""; if (info.ok) ed.appendChild(note);
  const err = document.createElement("p"); err.className = "note warn isferr"; err.id = "isfErr"; ed.appendChild(err);
  const showErr = () => { const e = !info.ok ? info.err : R.layerError(L.id); err.hidden = !e; err.textContent = e ? "Error en el shader: " + e : ""; };
  showErr(); const tick = setInterval(() => { if (!document.body.contains(err)) return clearInterval(tick); showErr(); }, 700);
  const setCode = (code, guide, keepOpen) => {
    const keep = { g: L.p.g || "", g2: L.p.g2 || "" }; L.p = { code, ...keep, ...isfDefaults(code) }; L.anim = {};
    if (guide && !L.p.g) { const g = guides.find(x => x.type === (guide === "depth" ? "g_depth" : "g_seg")); if (g) L.p.g = g.id; }
    lookName = ""; commit(); changed(true); openEditor(L.id); if (keepOpen) { const b = [...$("layerEditor").querySelectorAll("button")].find(x => x.textContent === "Editar código"); if (b) b.click(); } };
  const r1 = document.createElement("div"); r1.className = "row"; const l1 = document.createElement("div"); l1.className = "lab"; l1.textContent = "Ejemplos";
  const ch = document.createElement("div"); ch.className = "chips";
  for (const ex of ISF_EXAMPLES) { const b = chipEl(ex.name, ex.code === L.p.code); if (ex.guide) b.classList.add("guide"); b.title = ex.guide === "depth" ? "usa la profundidad" : ex.guide === "seg" ? "usa la máscara de personas y objetos" : "";
    b.addEventListener("click", () => setCode(ex.code, ex.guide)); ch.appendChild(b); }
  const h1 = document.createElement("div"); h1.className = "hintx"; h1.textContent = "Los verdes usan una guía: poné antes una capa de Profundidad o de Personas y objetos y elegila abajo.";
  r1.append(l1, ch, h1); ed.appendChild(r1);
  const acts = document.createElement("div"); acts.className = "acts";
  const open = document.createElement("button"); open.className = "act ghost"; open.textContent = "Abrir .fs";
  const fin = document.createElement("input"); fin.type = "file"; fin.accept = ".fs,.frag,.glsl,.txt,text/plain"; fin.hidden = true;
  fin.addEventListener("change", async () => { const f = fin.files && fin.files[0]; if (!f) return; if (f.size > 64e3) { toast("El archivo es demasiado grande para un shader."); return; }
    const code = await f.text(); const sh = parseISF(code); if (!sh.ok) { toast("No es un shader ISF: " + sh.err, 6000); return; } setCode(code, ""); toast("Shader cargado: " + (sh.name || f.name), 2000); });
  open.addEventListener("click", () => fin.click());
  const edit = document.createElement("button"); edit.className = "act ghost"; edit.textContent = "Editar código";
  const save = document.createElement("button"); save.className = "act ghost"; save.textContent = "Bajar .fs";
  save.addEventListener("click", () => download(new File([L.p.code], (layerName(L).replace(/[^\w\-áéíóúñ ]+/gi, "").trim().replace(/\s+/g, "-") || "shader") + ".fs", { type: "text/plain" })));
  acts.append(open, edit, save, fin); ed.appendChild(acts);
  const box = document.createElement("div"); box.className = "isfcode"; box.hidden = true;
  const ta = document.createElement("textarea"); ta.spellcheck = false; ta.value = L.p.code; ta.rows = 16;
  const apply = document.createElement("button"); apply.className = "act pri"; apply.textContent = "Aplicar";
  apply.addEventListener("click", () => { const sh = parseISF(ta.value); if (!sh.ok) { err.hidden = false; err.textContent = "Error en el shader: " + sh.err; return; }
    const keepVals = { ...L.p }; setCode(ta.value, "", true); for (const d of paramsOf(L)) if (keepVals[d.k] !== undefined && d.t !== "g") L.p[d.k] = keepVals[d.k]; persist(); dirty = true; });
  ta.addEventListener("keydown", e => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); apply.click(); } });
  box.append(ta, apply); ed.appendChild(box);
  edit.addEventListener("click", () => { box.hidden = !box.hidden; edit.textContent = box.hidden ? "Editar código" : "Ocultar código"; if (!box.hidden) ta.focus(); });
}
function closeEditor() { selIdBefore = selId; selId = null; catalogOpen = false; viewGuide = null; $("catalog").hidden = true; $("layerEditor").hidden = true; $("layerListBox").hidden = false; buildLayers(); dirty = true; }

// ---------- editor de una capa ----------
const ANIM_SHAPES = [["sin", "Seno"], ["tri", "Triángulo"], ["saw", "Rampa"], ["sq", "Cuadrada"], ["noise", "Ruido"], ["step", "Saltos"]];
const FMT = { ev: v => (v > 0 ? "+" : "") + v.toFixed(2) + " EV", pm: v => (v > 0 ? "+" : "") + Math.round(v * 100), pm3: v => (v > 0 ? "+" : "") + (v * 100).toFixed(1) + "%", deg: v => Math.round(v) + "°", deg1: v => (+v).toFixed(1) + "°", sides: v => v < 2 ? "no" : Math.round(v) + " lados",
  px: v => v.toFixed(1) + " px", x: v => v.toFixed(2) + "×", int: v => String(Math.round(v)), fr: v => Math.round(v) + " cuadros", f30: v => v < 0.5 ? "no" : (v / 30).toFixed(2) + " s", frN: v => v <= 1 ? "todos" : Math.round(v) + " cuadros",
  pct: v => Math.round(v * 100) + "%", sec: v => v.toFixed(2).replace(/0$/, "") + " s", frA: v => v < 1 ? "auto" : v == 1 ? "todos" : Math.round(v) + " cuadros", x0: v => Math.round(v) + "×", secN: v => v < 0.1 ? "nunca" : (+v).toFixed(1) + " s", bands: v => v <= 1 ? "continuo" : Math.round(v) + "", pct2: v => (v * 100).toFixed(2) + "%", hz: v => v.toFixed(2) + " Hz" };
const fmtVal = (d, v) => d.f && FMT[d.f] ? FMT[d.f](+v) : d.isf && (d.min < 0 || d.max > 1) ? (+v).toFixed(Math.abs(d.max - d.min) >= 20 ? 0 : Math.abs(d.max - d.min) >= 2 ? 1 : 3) : Math.round(v * 100) + "%";
function paintRange(el) { el.style.setProperty("--p", ((el.value - el.min) / (el.max - el.min) * 100) + "%"); }
function chipEl(label, pressed, color) { const b = document.createElement("button"); b.className = "chip"; b.setAttribute("aria-pressed", String(pressed)); if (color) { const s = document.createElement("i"); s.className = "sw8"; s.style.background = color; b.appendChild(s); } b.appendChild(document.createTextNode(label)); return b; }
function openEditor(id) {
  const L = stack.find(l => l.id === id); if (!L) return closeEditor();
  selId = id; catalogOpen = false; const ed = $("layerEditor"); ed.innerHTML = "";
  const i = idx(id), d = DEFS[L.type], guides = guidesBefore(i);
  const head = document.createElement("div"); head.className = "edhead";
  head.innerHTML = '<button class="act ghost" data-a="back">← Capas</button><input type="text" maxlength="40"><button class="act ghost" data-a="eye"></button>';
  const nm = head.querySelector("input"); nm.value = L.name; nm.placeholder = d.name; nm.addEventListener("input", () => { L.name = nm.value; persist(); commitSoon(); });
  const eye = head.querySelector('[data-a="eye"]'); eye.textContent = L.on ? "●" : "○"; eye.addEventListener("click", () => { L.on = !L.on; eye.textContent = L.on ? "●" : "○"; commit(); changed(); });
  head.querySelector('[data-a="back"]').addEventListener("click", closeEditor); ed.appendChild(head);
  const desc = document.createElement("p"); desc.className = "note"; desc.textContent = d.desc + (d.video ? " Se ve en la vista previa renderizada y al exportar." : ""); ed.appendChild(desc);
  if (L.type === "isf") isfBlock(L, ed, guides);
  if (L.type === "particles" && !E.f32RT) { const n = document.createElement("p"); n.className = "note"; n.textContent = "La placa de este equipo no permite guardar posiciones con la precisión que hace falta: acá las partículas no se ven."; ed.appendChild(n); }
  if (L.type === "lut") { const r = document.createElement("div"); r.className = "acts"; const b = document.createElement("button"); b.className = "act pri"; b.textContent = L.p.lut ? "Cambiar LUT" : "Abrir .cube"; const n = document.createElement("span"); n.className = "note"; n.textContent = L.p.lutName || (L.p.lut ? "LUT cargada" : "Todavía no cargaste ninguna."); const fi = document.createElement("input"); fi.type = "file"; fi.hidden = true;
    fi.addEventListener("change", async () => { const q = fi.files[0]; if (!q) return; try { if (q.size > 30e6) throw new Error("es demasiado grande"); const l = parseCube(await q.text()); L.p.lut = l.data; L.p.lutName = l.name || q.name.replace(/\.cube$/i, ""); commit(); changed(true); openEditor(L.id); } catch (e) { toast("No se pudo usar esa LUT: " + e.message, 5000); } }); b.addEventListener("click", () => fi.click()); r.append(b, fi, n); ed.appendChild(r); }
  if (L.type === "clones" && item() && item().kind === "vid") { const b = document.createElement("button"); b.className = "act pri"; b.textContent = "Elegir objetos en el video"; b.style.alignSelf = "flex-start";
    b.addEventListener("click", () => ED.openEdit("objs")); ed.appendChild(b); }
  if (d.kind === "ml" || L.type === "g_depth" || L.type === "g_seg") { const st = document.createElement("p"); st.className = "note warn"; st.id = "edStatus"; ed.appendChild(st);
    // mapas guardados: cuántos hay y cómo forzar que se calculen de nuevo
    const cr = document.createElement("div"); cr.className = "acts"; const cn = document.createElement("span"); cn.className = "note"; cn.id = "edMaps";
    const rb = document.createElement("button"); rb.className = "act ghost"; rb.textContent = "Recalcular mapas";
    rb.addEventListener("click", () => { R.clearMaps(L.type === "g_depth" ? "d" : "s"); R.reset(); dirty = true; refreshEditorStatus(); toast("Se vuelven a calcular", 1200); });
    cr.append(rb, cn); ed.appendChild(cr);
    if (L.type === "g_seg") { // recorte tocando la imagen
      const pr = document.createElement("div"); pr.className = "acts"; const pb = document.createElement("button"); pb.className = "act pri"; pb.textContent = "Elegir tocando la imagen";
      pb.addEventListener("click", () => { const it = item(); if (!it || it.kind === "cam") { toast("Abrí una foto o un video."); return; } if (L.p.target !== "pick") { L.p.target = "pick"; commit(); } ED.openEdit("cut"); });
      const pn = document.createElement("p"); pn.className = "note"; const it = item(), c = it && it.cut;
      pn.textContent = "Para cualquier cosa (una flor, una pared, el cielo): tocás lo que querés y, en video, lo seguís con keyframes. " + (c && c.fr.size ? "Este " + (it.kind === "vid" ? "video" : "archivo") + " tiene recorte en " + c.fr.size + (c.fr.size === 1 ? " cuadro." : " cuadros.") : "Todavía no hay nada elegido en este archivo.");
      pr.appendChild(pb); ed.append(pr, pn); } }
  const rows = []; // filas con condición "when"
  for (const pd of paramsOf(L)) {
    if (pd.t === "h") { const s = document.createElement("div"); s.className = "sec"; s.textContent = pd.l; ed.appendChild(s); continue; }
    if (pd.video && item() && item().kind === "img") continue;
    const row = document.createElement("div"); row.className = "row"; if (pd.when) rows.push([row, pd.when]);
    if (pd.t === "r") {
      const lab = document.createElement("div"); lab.className = "lab"; lab.innerHTML = `<span></span><span class="r"><b></b><button class="animbtn" aria-label="Animar">∿</button></span>`;
      lab.firstChild.textContent = pd.l; const val = lab.querySelector("b"), ab = lab.querySelector(".animbtn");
      const inp = document.createElement("input"); inp.type = "range"; inp.min = pd.min; inp.max = pd.max; inp.step = pd.step; inp.value = L.p[pd.k]; if (pd.hue) inp.className = "hue";
      const paint = () => { paintRange(inp); val.textContent = fmtVal(pd, inp.value); }; paint();
      inp.addEventListener("input", () => { L.p[pd.k] = +inp.value; const an = L.anim[pd.k]; if (an && an.src === "keys") { pauseForKeys(); setKey(an, keyTime(), +inp.value); drawKeys && drawKeys(); } paint(); persist(); dirty = true; lookName = ""; });
      inp.addEventListener("change", () => { commit(); syncWhen(); });
      row.append(lab, inp);
      if (pd.hint) { const h = document.createElement("div"); h.className = "hintx"; h.textContent = pd.hint; row.appendChild(h); }
      if (pd.hue) { const pb = document.createElement("button"); pb.className = "act ghost"; pb.textContent = "Tomar color de la imagen"; pb.style.alignSelf = "flex-start";
        pb.addEventListener("click", () => { picking = { type: "color", id: L.id, k: pd.k }; if (!video.paused) video.pause(); hint("Tocá el color a seguir", 0); }); row.appendChild(pb); }
      let drawKeys = null; const box = document.createElement("div"); row.appendChild(box);
      const drawAnim = () => { box.innerHTML = ""; const a = L.anim[pd.k]; ab.classList.toggle("on", !!a); drawKeys = null; if (!a) { box.className = ""; return; } box.className = "animbox";
        drawKeys = sourceBox(box, L, pd, inp, paint, () => drawAnim(), guides);
        if (a.src) return;
        const ch = document.createElement("div"); ch.className = "chips"; for (const [v, l] of ANIM_SHAPES) { const b = chipEl(l, a.s === v); b.addEventListener("click", () => { a.s = v; commit(); dirty = true; drawAnim(); }); ch.appendChild(b); }
        box.appendChild(ch);
        for (const [k, l, mn, mx, st, f] of [["f", "Velocidad", 0.02, 4, 0.01, v => v.toFixed(2) + " Hz"], ["a", "Amplitud", 0, 1, 0.01, v => Math.round(v * 100) + "%"], ["p", "Fase", 0, 1, 0.01, v => Math.round(v * 360) + "°"]]) {
          const r2 = document.createElement("div"); r2.className = "row"; const l2 = document.createElement("div"); l2.className = "lab"; l2.innerHTML = "<span></span><b></b>"; l2.firstChild.textContent = l;
          const i2 = document.createElement("input"); i2.type = "range"; i2.min = mn; i2.max = mx; i2.step = st; i2.value = a[k];
          const p2 = () => { paintRange(i2); l2.querySelector("b").textContent = f(+i2.value); }; p2();
          i2.addEventListener("input", () => { a[k] = +i2.value; p2(); dirty = true; persist(); }); i2.addEventListener("change", commit); r2.append(l2, i2); box.appendChild(r2); }
        const rm = document.createElement("button"); rm.className = "act ghost"; rm.textContent = "Quitar animación"; rm.style.alignSelf = "flex-start";
        rm.addEventListener("click", () => { delete L.anim[pd.k]; commit(); changed(); drawAnim(); }); box.appendChild(rm); };
      ab.addEventListener("click", () => { if (L.anim[pd.k]) delete L.anim[pd.k]; else { L.anim[pd.k] = { s: "sin", f: 0.25, a: 0.4, p: 0 }; if (item() && item().kind === "img") { photoPlay = true; photoT0 = now(); } } commit(); changed(); drawAnim(); });
      drawAnim();
    } else if (pd.t === "c") {
      const lab = document.createElement("div"); lab.className = "lab"; lab.textContent = pd.l; const ch = document.createElement("div"); ch.className = "chips";
      for (const o of pd.opts) { const b = chipEl(o[1], L.p[pd.k] === o[0], o[2]); b.addEventListener("click", () => { L.p[pd.k] = o[0]; [...ch.children].forEach(x => x.setAttribute("aria-pressed", String(x === b))); commit(); changed(); syncWhen(); }); ch.appendChild(b); }
      row.append(lab, ch); if (pd.hint) { const h = document.createElement("div"); h.className = "hintx"; h.textContent = pd.hint; row.appendChild(h); }
    } else if (pd.t === "s") {
      const b = document.createElement("button"); b.className = "sw"; b.setAttribute("role", "switch"); b.setAttribute("aria-checked", String(!!L.p[pd.k])); b.innerHTML = "<span></span><i></i>"; b.firstChild.textContent = pd.l;
      b.addEventListener("click", () => { L.p[pd.k] = !L.p[pd.k]; b.setAttribute("aria-checked", String(!!L.p[pd.k])); commit(); changed(); syncWhen(); }); row.appendChild(b);
    } else if (pd.t === "k") { // color (shaders ISF)
      const lab = document.createElement("div"); lab.className = "lab"; lab.innerHTML = "<span></span><b></b>"; lab.firstChild.textContent = pd.l;
      const inp = document.createElement("input"); inp.type = "color"; inp.className = "colorin"; inp.value = /^#[0-9a-f]{6}$/i.test(L.p[pd.k]) ? L.p[pd.k] : pd.def; lab.querySelector("b").textContent = inp.value;
      inp.addEventListener("input", () => { L.p[pd.k] = inp.value; lab.querySelector("b").textContent = inp.value; persist(); dirty = true; lookName = ""; });
      inp.addEventListener("change", commit); row.append(lab, inp);
    } else if (pd.t === "x") {
      const lab = document.createElement("div"); lab.className = "lab"; lab.textContent = pd.l; const inp = document.createElement("input"); inp.type = "text"; inp.maxLength = 40; inp.value = L.p[pd.k] || "";
      inp.addEventListener("input", () => { L.p[pd.k] = inp.value; persist(); dirty = true; commitSoon(); }); row.append(lab, inp);
    } else if (pd.t === "g") {
      const lab = document.createElement("div"); lab.className = "lab"; lab.textContent = pd.l; const ch = document.createElement("div"); ch.className = "chips";
      const opts = [["", "Ninguna"], ...guides.map(g => [g.id, layerName(g)])];
      for (const o of opts) { const b = chipEl(o[1], (L.p[pd.k] || "") === o[0]); if (o[0]) b.classList.add("guide"); b.addEventListener("click", () => { L.p[pd.k] = o[0]; [...ch.children].forEach(x => x.setAttribute("aria-pressed", String(x === b))); commit(); changed(); syncWhen(); }); ch.appendChild(b); }
      row.append(lab, ch);
      if (!guides.length) { const h = document.createElement("div"); h.className = "hintx"; h.textContent = "No hay guías arriba de esta capa. Agregá una (Profundidad, Movimiento, Glitch en modo guía…) y ponela antes."; row.appendChild(h); }
      else if (pd.hint) { const h = document.createElement("div"); h.className = "hintx"; h.textContent = pd.hint; row.appendChild(h); }
    }
    ed.appendChild(row);
  }
  // entrada: de dónde lee la capa
  if (L.type !== "group") {
    const s = document.createElement("div"); s.className = "sec"; s.textContent = "Entrada · qué imagen lee"; ed.appendChild(s); const c = document.createElement("div"); c.className = "chips";
    const opts = [["prev", "Lo de arriba"], ["orig", "El original"], ...(DEFS[L.type].kind === "ml" ? [] : [["fb", "Cuadro anterior"]]), ...stack.slice(0, i).filter(x => x.id !== L.id && !(x.type === "group" && L.grp === x.id)).map(x => [x.id, layerName(x)])];
    const h = document.createElement("div"); h.className = "hintx"; const why = () => h.textContent = L.inp === "fb" ? "Feedback: lee el resultado final del cuadro anterior. Bajá la opacidad para que se vaya desvaneciendo." : L.inp === "orig" ? "Lee la imagen sin capas." : (L.inp || "prev") === "prev" ? "Lo normal: lee el resultado de las capas de arriba." : "Lee el resultado de esa capa y lo mezcla sobre lo de arriba.";
    for (const [v, l] of opts) { const b = chipEl(l, (L.inp || "prev") === v); const g = stack.find(x => x.id === v); if (g && g.out === "guide") b.classList.add("guide"); b.addEventListener("click", () => { L.inp = v; [...c.children].forEach(x => x.setAttribute("aria-pressed", String(x === b))); why(); if (v === "fb" && item() && item().kind === "img") { photoPlay = true; photoT0 = now(); } R.reset(); commit(); changed(); }); c.appendChild(b); }
    why(); ed.append(c, h);
  }
  // mezcla
  const outGuide = L.out === "guide";
  if (!outGuide) {
    const s = document.createElement("div"); s.className = "sec"; s.textContent = "Mezcla"; ed.appendChild(s);
    const r1 = document.createElement("div"); r1.className = "row"; r1.innerHTML = '<div class="lab"><span>Opacidad</span><b></b></div>';
    const op = document.createElement("input"); op.type = "range"; op.min = 0; op.max = 1; op.step = 0.01; op.value = L.op; const pv = () => { paintRange(op); r1.querySelector("b").textContent = Math.round(op.value * 100) + "%"; }; pv();
    op.addEventListener("input", () => { L.op = +op.value; pv(); dirty = true; persist(); }); op.addEventListener("change", commit); r1.appendChild(op); ed.appendChild(r1);
    const r2 = document.createElement("div"); r2.className = "row"; r2.innerHTML = '<div class="lab">Modo</div>'; const ch = document.createElement("div"); ch.className = "chips";
    for (const [v, l] of BLENDS) { const b = chipEl(l, L.blend === v); b.addEventListener("click", () => { L.blend = v; [...ch.children].forEach(x => x.setAttribute("aria-pressed", String(x === b))); commit(); changed(); }); ch.appendChild(b); }
    r2.appendChild(ch); ed.appendChild(r2);
    // máscara
    const s2 = document.createElement("div"); s2.className = "sec"; s2.textContent = "Máscara · dónde se aplica"; ed.appendChild(s2);
    const r3 = document.createElement("div"); r3.className = "row"; const ch3 = document.createElement("div"); ch3.className = "chips";
    const mopts = [["none", "En toda la imagen"], ["luma", "Según su luz"], ...guides.map(g => [g.id, layerName(g)])];
    const m = L.mask; const mb = document.createElement("div"); mb.className = "row";
    for (const [v, l] of mopts) { const b = chipEl(l, m.src === v); if (v !== "none" && v !== "luma") b.classList.add("guide"); b.addEventListener("click", () => { m.src = v; [...ch3.children].forEach(x => x.setAttribute("aria-pressed", String(x === b))); mb.hidden = v === "none"; commit(); changed(); }); ch3.appendChild(b); }
    r3.appendChild(ch3); ed.appendChild(r3);
    mb.hidden = m.src === "none";
    for (const [k, l] of [["lo", "Desde"], ["hi", "Hasta"], ["soft", "Suavidad"]]) {
      const r = document.createElement("div"); r.className = "row"; r.innerHTML = '<div class="lab"><span></span><b></b></div>'; r.querySelector("span").textContent = l;
      const inp = document.createElement("input"); inp.type = "range"; inp.min = 0; inp.max = k === "soft" ? 0.5 : 1; inp.step = 0.01; inp.value = m[k];
      const pv2 = () => { paintRange(inp); r.querySelector("b").textContent = Math.round(inp.value * 100) + "%"; }; pv2();
      inp.addEventListener("input", () => { m[k] = +inp.value; pv2(); dirty = true; persist(); }); inp.addEventListener("change", commit); r.appendChild(inp); mb.appendChild(r);
    }
    const inv = document.createElement("button"); inv.className = "sw"; inv.setAttribute("role", "switch"); inv.setAttribute("aria-checked", String(!!m.inv)); inv.innerHTML = "<span>Invertir máscara</span><i></i>";
    inv.addEventListener("click", () => { m.inv = !m.inv; inv.setAttribute("aria-checked", String(m.inv)); commit(); changed(); }); mb.appendChild(inv);
    const mn = document.createElement("p"); mn.className = "note"; mn.textContent = "La capa se aplica donde la guía (o la luz) está entre Desde y Hasta. Ejemplo: una Profundidad arriba y acá Desde 0, Hasta 40% = solo en lo lejano."; mb.appendChild(mn);
    ed.appendChild(mb);
  }
  // salida
  const s4 = document.createElement("div"); s4.className = "sec"; s4.textContent = "Salida"; ed.appendChild(s4);
  const ch4 = document.createElement("div"); ch4.className = "chips";
  for (const [v, l] of [["img", "Cambia la imagen"], ["guide", "Solo guía (no se ve)"]]) { const b = chipEl(l, L.out === v); if (v === "guide") b.classList.add("guide");
    b.addEventListener("click", () => { L.out = v; if (v === "img" && viewGuide === L.id) viewGuide = null; fixGuideRefs(); commit(); changed(true); openEditor(L.id); }); ch4.appendChild(b); }
  ed.appendChild(ch4);
  if (outGuide) { const vg = document.createElement("button"); vg.className = "sw"; vg.setAttribute("role", "switch"); vg.setAttribute("aria-checked", String(viewGuide === L.id)); vg.innerHTML = "<span>Ver la guía en la vista previa</span><i></i>";
    vg.addEventListener("click", () => { viewGuide = viewGuide === L.id ? null : L.id; vg.setAttribute("aria-checked", String(viewGuide === L.id)); dirty = true; }); ed.appendChild(vg);
    const users = stack.filter(x => x.p.g === L.id || x.p.g2 === L.id || x.inp === L.id || Object.values(x.anim || {}).some(q => q && (q.id === L.id || (q.of || "").includes(L.id))) || (x.mask && x.mask.src === L.id)).map(layerName);
    const un = document.createElement("p"); un.className = "note"; un.textContent = users.length ? "La usan: " + users.join(", ") + "." : "Ninguna capa la usa todavía: elegila como guía o máscara en una capa de abajo."; ed.appendChild(un); }
  // acciones
  const acts = document.createElement("div"); acts.className = "acts"; acts.style.marginTop = "8px";
  const dup = document.createElement("button"); dup.className = "act ghost"; dup.textContent = "Duplicar"; dup.addEventListener("click", () => dupLayer(L));
  const rm = document.createElement("button"); rm.className = "act danger"; rm.textContent = "Eliminar"; rm.addEventListener("click", () => { stack.splice(idx(L.id), blockLen(stack, idx(L.id))); fixGroups(stack); fixGuideRefs(); if (viewGuide === L.id) viewGuide = null; commit(); closeEditor(); changed(true); });
  const up = document.createElement("button"); up.className = "act ghost"; up.textContent = "▲ Subir"; up.addEventListener("click", () => { moveLayer(idx(L.id), idx(L.id) - 1); openEditor(L.id); });
  const dn = document.createElement("button"); dn.className = "act ghost"; dn.textContent = "▼ Bajar"; dn.addEventListener("click", () => { moveLayer(idx(L.id), idx(L.id) + 1); openEditor(L.id); });
  const gb = document.createElement("button"); gb.className = "act ghost"; gb.textContent = L.type === "group" ? "Desagrupar" : L.grp ? "Sacar del grupo" : "Agrupar con la de abajo";
  gb.addEventListener("click", () => {
    if (L.type === "group") { stack.splice(idx(L.id), 1); fixGroups(stack); fixGuideRefs(); commit(); closeEditor(); changed(true); return; }
    if (L.grp) { const at = idx(L.id), g = L.grp; delete L.grp; stack.splice(at, 1); let e = stack.findIndex(x => x.id === g); e += blockLen(stack, e); stack.splice(e, 0, L); fixGroups(stack); fixGuideRefs(); commit(); changed(true); openEditor(L.id); return; }
    const G2 = newLayer("group"); groupWith(stack, idx(L.id), G2); commit(); changed(true); openEditor(G2.id); toast("Grupo armado. Para sumar otra capa, subila hasta que entre.", 3500); });
  acts.append(dup, up, dn, gb, rm); ed.appendChild(acts);
  const syncWhen = () => { for (const [row, w] of rows) row.hidden = !whenOk(w, L.p); };
  syncWhen(); refreshEditorStatus();
  $("layerListBox").hidden = true; $("catalog").hidden = true; ed.hidden = false; $("panel-layers").scrollTop = 0;
}
function refreshEditorStatus() {
  const el = $("edStatus"), L = stack.find(l => l.id === selId); if (!el || !L) return;
  const key = L.type === "g_depth" ? (L.p.model === "fast" ? "depthFast" : "depth") : L.p.target === "pick" ? "samEnc" : "seg", m = ML.model(key);
  el.textContent = m.state === "ready" ? "Modelo listo en " + (m.ep === "webgpu" ? "GPU" : "CPU") + " · " + Math.round(m.ms) + " ms por cuadro." : m.state === "error" ? "Error del modelo: " + m.err :
    m.state === "idle" ? "El modelo (" + ML.MODELS[key].mb + " MB) se baja la primera vez que se usa." : "Preparando el modelo…";
  const mc = $("edMaps"); if (mc) { const n = R.mapCount(L.type === "g_depth" ? "d" : "s"); mc.textContent = L.p.cache === false ? "Sin guardar: se calcula cada vez." : n ? n + (n === 1 ? " mapa guardado" : " mapas guardados") : "Todavía no hay mapas guardados."; }
}

function pauseForKeys() { const it = item(); if (!it) return; if (it.kind === "vid") { if (!video.paused) video.pause(); } else if (photoPlay && hasAnim()) { photoStop = keyTime(); photoPlay = false; syncUI(); } }
function goTime(t) { const it = item(); if (!it) return; pauseForKeys(); if (it.kind === "vid") { video.currentTime = clamp(t + 0.001, 0, it.dur); } else photoStop = t; dirty = true; syncUI(); }
// deslizador suelto con rótulo, para los paneles armados por código
function miniRange(box, label, get, set, mn, mx, st, f) {
  const r = document.createElement("div"); r.className = "row"; r.innerHTML = '<div class="lab"><span></span><b></b></div>'; r.querySelector("span").textContent = label;
  const i = document.createElement("input"); i.type = "range"; i.min = mn; i.max = mx; i.step = st; i.value = get(); const p = () => { paintRange(i); r.querySelector("b").textContent = f(+i.value); }; p();
  i.addEventListener("input", () => { set(+i.value); p(); dirty = true; lookName = ""; persist(); }); i.addEventListener("change", commit); r.appendChild(i); box.appendChild(r); return r;
}
// qué mueve un control: onda, mapa, valor o keyframes. Devuelve cómo redibujar los keyframes (o null)
function sourceBox(box, L, pd, inp, paint, redraw, guides) {
  const a = L.anim[pd.k], maps = mapKeys(L.type).includes(pd.k), kind = a.src || "wave", i = idx(L.id), above = stack.slice(0, i), set = o => { L.anim[pd.k] = o; commit(); changed(); redraw(); };
  const fresh = { lo: pd.min, hi: pd.max, g: 1 };
  const ch = document.createElement("div"); ch.className = "chips srcs";
  const add = (el, l, on, fn, guide) => { const b = chipEl(l, on); if (guide) b.classList.add("guide"); b.addEventListener("click", fn); el.appendChild(b); return b; };
  const say = t => { const h = document.createElement("div"); h.className = "hintx"; h.textContent = t; box.appendChild(h); };
  add(ch, "Onda", kind === "wave", () => { set({ s: "sin", f: 0.25, a: 0.4, p: 0 }); if (item() && item().kind === "img") { photoPlay = true; photoT0 = now(); } });
  if (maps) add(ch, "Mapa", kind === "map", () => guides.length ? set({ src: "map", id: guides[guides.length - 1].id, ...fresh }) : toast("Poné antes una guía (Profundidad, Personas, Bordes…) arriba de esta capa.", 4000), true);
  add(ch, "Valor", kind === "val", () => set({ src: "val", of: L.grp ? "mac:" + L.grp + ":m1" : "clip", ...fresh, sm: 0.5 }));
  add(ch, "Keyframes", kind === "keys", () => { pauseForKeys(); set({ src: "keys", k: [[+keyTime().toFixed(3), +L.p[pd.k]]], e: "smooth" }); });
  box.appendChild(ch);
  if (kind === "map" || kind === "val") {
    const c2 = document.createElement("div"); c2.className = "chips"; box.appendChild(c2);
    if (kind === "map") for (const g of guides) add(c2, layerName(g), a.id === g.id, () => set({ ...a, id: g.id }), true);
    else { const opt = (of, l, g) => add(c2, l, a.of === of, () => set({ ...a, of }), g);
      if (L.grp) for (const n of [1, 2, 3]) opt("mac:" + L.grp + ":m" + n, "Control " + n + " del grupo");
      for (const [v, l] of VALUES) if (v === "clip" || (item() && item().kind === "vid")) opt(v, l);
      for (const g of guides) opt("avg:" + g.id, "Cuánto ocupa: " + layerName(g), true);
      for (const b of above) if (b.type === "blobs" || (b.type === "g_seg" && b.p.target !== "pick")) for (const [v, l] of BLOB_VALUES) opt("blob:" + b.id + ":" + v, layerName(b) + ": " + l); }
    const dark = kind === "map" ? "En lo oscuro" : "Con señal en 0", light = kind === "map" ? "En lo claro" : "Con señal en 1";
    miniRange(box, dark, () => a.lo, v => a.lo = v, pd.min, pd.max, pd.step, v => fmtVal(pd, v)); miniRange(box, light, () => a.hi, v => a.hi = v, pd.min, pd.max, pd.step, v => fmtVal(pd, v));
    miniRange(box, "Curva", () => a.g || 1, v => a.g = v, 0.25, 4, 0.05, v => v.toFixed(2) + "×"); if (kind === "val") miniRange(box, "Suavizado", () => a.sm || 0, v => a.sm = v, 0, 1, 0.01, v => Math.round(v * 100) + "%");
    say(kind === "map" ? "El control cambia en cada punto de la imagen según la guía. En Profundidad, claro es cerca." : "Un número por cuadro mueve el control entre esos dos valores.");
  }
  let drawKeys = null;
  if (kind === "keys") {
    const c3 = document.createElement("div"); c3.className = "chips"; const c4 = document.createElement("div"); c4.className = "chips"; box.append(c3, c4);
    drawKeys = () => { c3.innerHTML = ""; for (const [t, v] of a.k) add(c3, "◆ " + fmtS(t) + " · " + fmtVal(pd, v), Math.abs(t - keyTime()) < KEY_TOL, () => { goTime(t); inp.value = L.p[pd.k] = v; paint(); setTimeout(drawKeys, 120); });
      add(c3, "◆ Quitar", false, () => { const n = a.k.length; dropKey(a, keyTime()); if (a.k.length === n) { toast("Tocá un ◆ para ir a él y después Quitar.", 2500); return; } if (!a.k.length) { set(undefined); delete L.anim[pd.k]; commit(); redraw(); return; } commit(); dirty = true; drawKeys(); }); };
    drawKeys(); for (const [v, l] of [["smooth", "Suave"], ["lin", "Recta"], ["step", "Salto"]]) add(c4, l, (a.e || "smooth") === v, () => set({ ...a, e: v }));
    say("Andá a otro momento y mové el control de arriba: se agrega un keyframe solo.");
  }
  if (kind !== "wave") { const rm = document.createElement("button"); rm.className = "act ghost"; rm.textContent = "Quitar"; rm.style.alignSelf = "flex-start"; rm.addEventListener("click", () => { delete L.anim[pd.k]; commit(); changed(); redraw(); }); box.appendChild(rm); }
  return drawKeys;
}

// ---------- encuadre ----------
function chipRow(el, list, get, set) { el.innerHTML = ""; for (const [v, l] of list) { const b = chipEl(l, String(get()) === String(v)); b.dataset.v = v; b.addEventListener("click", () => { set(v); persist(); dirty = true; looksDirty = true; syncUI(); }); el.appendChild(b); } }
function sliderBind(id, get, set, fmt) { const el = $(id), lab = $(id + "V"); el.addEventListener("input", () => { set(+el.value); paintRange(el); if (lab) lab.textContent = fmt(+el.value); dirty = true; persist(); }); return () => { el.value = get(); paintRange(el); if (lab) lab.textContent = fmt(+el.value); }; }
const syncZoom = sliderBind("zoom", () => item() ? item().crop.zoom : 1, v => { const it = item(); if (it) it.crop.zoom = v; }, v => v.toFixed(2) + "×");
const syncPdur = sliderBind("pdur", () => G.pdur, v => G.pdur = v, v => v + " s");
$("recenter").addEventListener("click", () => { const it = item(); if (!it) return; Object.assign(it.crop, { x: 0.5, y: 0.5, zoom: 1 }); dirty = true; syncUI(); });

// ---------- video: posición, recorte, velocidad, estabilización, punto ----------
function syncPos() { const it = item(); if (!it || it.kind !== "vid" || document.activeElement === $("pos")) return; $("pos").value = video.currentTime / it.dur; paintRange($("pos")); $("posV").textContent = fmtS(video.currentTime); }
$("pos").addEventListener("input", e => { const it = item(); if (!it || it.kind !== "vid") return; video.pause(); video.currentTime = +e.target.value * it.dur; paintRange(e.target); $("posV").textContent = fmtS(+e.target.value * it.dur); R.reset(); syncUI(); });
["trimA", "trimB"].forEach((id, j) => $(id).addEventListener("input", e => { const it = item(); if (!it || it.kind !== "vid") return;
  let v = +e.target.value * it.dur; if (j === 0) v = Math.min(v, it.trim[1] - 0.3); else v = Math.max(v, it.trim[0] + 0.3);
  it.trim[j] = clamp(v, 0, it.dur); video.pause(); video.currentTime = it.trim[j]; syncUI(); }));
const M = () => { const it = item(); return it && it.kind === "vid" ? motionOf(it) : null; };
const syncBlend = sliderBind("blend", () => (M() || {}).blend || 0, v => { if (M()) M().blend = v; }, v => v ? v + " cuadros" : "no");
// controles del movimiento atados por atributo (están en la pestaña Video y en el editor): data-mk deslizador, data-m interruptor, data-mchips opciones, data-mtext texto
const MFMT = { tsmooth: v => v ? Math.round(v * 100) + "%" : "clavado", lockMax: v => v.toFixed(2) + "×", tbox: v => (v * 100).toFixed(0) + "%", tsearch: v => v.toFixed(1) + "×", tmin: v => Math.round(v * 100) + "%",
  stabSmooth: v => Math.round(v * 100) + "%", margin: v => "+" + Math.round(v * 100) + "%", trail: v => v.toFixed(1) + " s" };
const MCHIPS = { tfrom: [["last", "Último ◆"], ["sel", "◆ elegido"], ["cursor", "Cursor"]], tlost: [["go", "Seguir e interpolar"], ["stop", "Frenar"]], tgap: [["smooth", "Curva"], ["line", "Recta"]],
  trate: [[0, "Solo los que quedan"], [5, "5 por s"], [10, "10 por s"], [15, "15 por s"], [30, "30 por s"]], lockFill: [["mirror", "Espejo"], ["blur", "Desenfoque"], ["black", "Negro"]], mstyle: [["reticle", "Mira"], ["box", "Esquinas"], ["dot", "Punto"]] };
const bound = [];
document.querySelectorAll("input[data-mk]").forEach(el => { const k = el.dataset.mk, labs = document.querySelectorAll(`b[data-mv="${k}"]`);
  el.addEventListener("input", () => { const m = M(); if (!m) return; m[k] = +el.value; paintRange(el); labs.forEach(l => l.textContent = MFMT[k](+el.value)); dirty = true; ED.markDirty(); });
  el.addEventListener("change", () => syncUI());
  bound.push(() => { const m = M(); if (!m) return; el.value = m[k]; paintRange(el); labs.forEach(l => l.textContent = MFMT[k](m[k])); }); });
document.querySelectorAll("[data-m]").forEach(el => { const k = el.dataset.m;
  el.addEventListener("click", () => { const m = M(); if (!m) return; m[k] = !m[k]; dirty = true; R.reset(); syncUI();
    if (k === "lock" && m.lock && !hasTrack(item())) toast("Falta el punto: elegilo en 2 · Seguimiento de punto."); });
  bound.push(() => { const m = M(); el.setAttribute("aria-checked", String(!!(m && m[k]))); }); });
document.querySelectorAll("[data-mchips]").forEach(el => { const k = el.dataset.mchips;
  for (const [v, label] of MCHIPS[k]) { const b = chipEl(label, false); b.dataset.v = v;
    b.addEventListener("click", () => { const m = M(); if (!m || ED.isRunning()) return; const set = () => { m[k] = v; if (k === "tgap") m.interp = true; };
      if (k === "trate" && m[k] !== v) ED.regrid(set); else set(); dirty = true; ED.markDirty(); R.reset(); syncUI(); });
    el.appendChild(b); }
  bound.push(() => { const m = M(); el.querySelectorAll(".chip").forEach(b => b.setAttribute("aria-pressed", String(!!m && String(m[k]) === b.dataset.v))); }); });
document.querySelectorAll("input[data-mtext]").forEach(el => { const k = el.dataset.mtext;
  el.addEventListener("input", () => { const m = M(); if (m) { m[k] = el.value; dirty = true; } });
  bound.push(() => { const m = M(); if (m && document.activeElement !== el) el.value = m[k]; }); });
$("pickBtn").addEventListener("click", () => { if (M()) ED.openEdit("track"); });
$("clearPt").addEventListener("click", () => { const it = item(); if (!M()) return; it.track = null; R.reset(); dirty = true; syncUI(); });
$("objsBtn").addEventListener("click", () => { if (!M()) return; ensureClones(); ED.openEdit("objs"); });
// deja listo un hyperlapse clásico y lleva a lo que falta
$("hyperBtn").addEventListener("click", () => { const m = M(); if (!m) return; if (m.speed < 2) { m.speed = 8; video.playbackRate = 8; } m.interp = m.lock = m.stab = true; m.tsmooth = 0; dirty = true; R.reset(); syncUI();
  if (!hasTrack(item())) { ED.openEdit("track"); toast("Tocá algo fijo (un cartel, una ventana) y después Trackear.", 4500); } else toast("Listo: velocidad, punto clavado y giro corregido.", 2500); });
$("analyzeBtn").addEventListener("click", () => { const it = item(); if (!it || it.kind !== "vid") return; if (!motionOf(it).stab) toast("Se usa para Estabilizar: activalo primero."); else runAnalysis(it); });
async function runAnalysis(it) {
  if (busy) return; busy = true; cancelReq = false; wake(); const back = video.currentTime;
  showProg("Analizando movimiento");
  try { await analyze(it, G.fps, video, (f, k, n) => setProg(f, "Cuadro " + k + " de " + n), () => cancelReq); }
  catch (e) { if (!cancelReq) { console.error(e); toast("No se pudo analizar: " + (e.message || e), 6000); } }
  await openItem(it).catch(() => { }); await seekEl(video, back); busy = false; R.reset(); dirty = true; syncUI(); $("prog").hidden = true;
}
function motionNotes(it) {
  const m = motionOf(it), has = hasTrack(it), cov = has ? trackCover(it) : 0, dur = Math.max(0, it.trim[1] - it.trim[0]) / m.speed, nOut = Math.max(1, Math.floor(dur * G.fps + 1e-6));
  const nTr = Math.floor((it.trim[1] - it.trim[0]) / trackGrid(it).step + 1e-6);
  $("motionNote").textContent = "Sale de " + dur.toFixed(1) + " s: " + nOut + " cuadros a " + G.fps + " fps" + (m.speed > 1 ? ", sin audio" : "") + "." + (m.blend && m.speed === 1 ? " La mezcla de cuadros solo se usa en hyperlapse." : "");
  $("ptState").textContent = has ? "trackeado " + Math.round(cov * 100) + "% del tramo" : "sin punto";
  $("ptNote").textContent = nTr + " cuadros para trackear. " + (has ? (cov < 0.995 ? "Los huecos se completan con 3 · Interpolar; las puntas quedan quietas." : "Completo.") : "Elegí algo que se vea en todo el tramo y tenga contraste.");
  $("pickBtn").textContent = has ? "Editar trackeo" : "Elegir y trackear punto"; $("clearPt").hidden = !has;
  const q = has && m.lock ? lockInfo(it, G.fmt, G.fps) : null;
  $("lockNote").textContent = !has ? "Necesita un punto trackeado." : !q ? "" : "Zoom que usa: " + q.z.toFixed(2) + "×. " + (q.need > q.z + 0.01 ? "Para no completar bordes necesitaría " + q.need.toFixed(2) + "×: subí el máximo o dejá que los complete." : "Alcanza sin completar bordes.");
  $("stabNote").textContent = (m.lock && has ? "Con el punto clavado, corrige solo el giro y los saltos de zoom alrededor del punto. " : "Corrige temblor, giro y zoom recortando un margen. ") + (m.stab ? (analysisReady(it, G.fps) ? "Cámara analizada." : "Se analiza al exportar, o tocá Analizar para verlo antes.") : "");
  const L = clonesLayer(), o = it.objs;
  $("objsNote").textContent = !L ? "Detecta personas y objetos en el video: tocá los que querés clonar. Agrega la capa Clones si no está."
    : L.p.target === "pick" ? (o && o.subs.length ? o.subs.length + (o.subs.length === 1 ? " objeto elegido" : " objetos elegidos") + " a mano." + (scanLeft(it) ? " Lo que falta detectar se detecta al exportar." : "") : "Ninguno elegido todavía: abrí el editor y tocá lo que querés clonar.")
    : "Clona: " + ({ person: "personas", largest: "el objeto más grande", all: "todo lo detectado" }[L.p.target] || L.p.target) + ". Para elegir a mano, abrí el editor.";
}
// capa Clones: la primera de la pila; el editor de objetos la crea si no hay
const clonesLayer = () => stack.find(l => l.type === "clones");
function ensureClones() { let L = clonesLayer(); if (!L) { L = newLayer("clones"); stack.push(L); commit(); changed(true); } return L; }
oenv.params = () => { const L = clonesLayer(); return L ? { target: L.p.target, conf: L.p.conf, res: +L.p.res || 480 } : { target: "person", conf: 0.35, res: 480 }; };
oenv.editing = () => ED.editMode === "objs";
// qué se clona en este cuadro, cuando se eligió a mano (lo usa la capa Clones al renderizar)
function pickFn(it, srcT) {
  if (it.kind !== "vid") return null;
  return Rs => { realDets(it, Rs, viewAt(it, srcT, G.fmt, G.fps), Rs.W, Rs.H); for (const d of Rs.dets) { d.mask = ML.detMask(Rs, d); d.sig = ML.maskSig(Rs, d, Rs.px); } return chooseDets(it, Rs.dets, srcT); };
}
Object.assign(ED.ctx, { item, clones: () => ensureClones().p, persist: () => { persist(); commitSoon(); }, syncUI, wake,
  onClose: () => { const it = item(); if (it && it.kind === "vid") video.playbackRate = Math.min(16, motionOf(it).speed); R.reset(); srcKey = null; dirty = true; syncUI(); } });

// ---------- cámara en vivo ----------
const cam = { video: document.createElement("video"), stream: null, facing: "environment", item: null, rec: null, t0: 0, recCanvas: document.createElement("canvas") };
cam.video.muted = true; cam.video.playsInline = true; cam.video.setAttribute("playsinline", "");
function camView(it) { return viewAt(it, 0, G.fmt, G.fps); }
async function startCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast("La cámara necesita https y un navegador compatible."); return; }
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: cam.facing }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    stopCameraStream(); cam.stream = s; cam.video.srcObject = s; await cam.video.play();
    cam.item = { id: "cam", kind: "cam", name: "cámara", w: cam.video.videoWidth, h: cam.video.videoHeight, crop: { x: 0.5, y: 0.5, zoom: 1 }, trim: [0, 0], meta: { date: new Date() } };
    mode = "cam"; cam.t0 = now(); video.pause(); R.reset(); srcKey = null; $("empty").hidden = true; $("camui").hidden = false; $("expBtn").disabled = true; renderStrip();
    $("sub").textContent = "Cámara en vivo · " + cam.item.w + "×" + cam.item.h; dirty = true; looksDirty = true; syncUI(); wake();
  } catch (e) { toast("No se pudo abrir la cámara: revisá los permisos y que la página esté en https.", 5000); }
}
function stopCameraStream() { if (cam.stream) { cam.stream.getTracks().forEach(t => t.stop()); cam.stream = null; } }
function stopCamera() { if (cam.rec) stopRec(); stopCameraStream(); mode = "edit"; $("camui").hidden = true; R.reset(); srcKey = null;
  if (cur >= 0) select(cur); else if (items.length) select(items.length - 1); else { $("empty").hidden = false; $("sub").textContent = "Capas para foto, video y cámara"; } renderStrip(); syncUI(); }
["camBtn", "emptyCam"].forEach(id => $(id).addEventListener("click", () => mode === "cam" ? stopCamera() : startCamera()));
$("camExit").addEventListener("click", stopCamera);
$("camFlip").addEventListener("click", () => { cam.facing = cam.facing === "user" ? "environment" : "user"; startCamera(); });
// foto: se procesa el cuadro actual en calidad final y se guarda también el original para editarlo después
$("shutter").addEventListener("click", async () => {
  if (busy || !cam.item) return; busy = true;
  try {
    const it = cam.item, raw = document.createElement("canvas"); raw.width = it.w; raw.height = it.h; raw.getContext("2d").drawImage(cam.video, 0, 0);
    if (cam.facing === "user") { const m = document.createElement("canvas"); m.width = it.w; m.height = it.h; const x = m.getContext("2d"); x.translate(it.w, 0); x.scale(-1, 1); x.drawImage(raw, 0, 0); raw.getContext("2d").drawImage(m, 0, 0); }
    const rawBlob = await new Promise(r => raw.toBlob(r, "image/jpeg", 0.95));
    const st = stamp(), rawFile = new File([rawBlob], "camara-" + st + "-original.jpg", { type: "image/jpeg", lastModified: Date.now() });
    const bmp = await createImageBitmap(raw), pit = { id: uid(), kind: "img", file: rawFile, name: rawFile.name, bitmap: bmp, w: it.w, h: it.h, crop: { ...it.crop }, trim: [0, 1], meta: { date: new Date() } };
    const out = await renderPhoto(pit, "turing-camara-" + st + ".jpg");
    items.push(pit); makeThumb(pit); ensureProject();
    showResult([out], false, " El original quedó en la tira para volver a editarlo.");
  } catch (e) { console.error(e); toast("No se pudo sacar la foto: " + e.message); }
  busy = false; R.reset(); dirty = true;
});
$("camRec").addEventListener("click", () => cam.rec ? stopRec() : startRec());
async function startRec() {
  const it = cam.item; if (!it) return; const [W, H] = outSize(it, G.fmt, Math.min(G.size, 1080)), k = Math.min(1, 720 / Math.min(W, H));
  const rc = cam.recCanvas; rc.width = even(W * k); rc.height = even(H * k);
  const st = rc.captureStream(30);
  try { const a = await navigator.mediaDevices.getUserMedia({ audio: true }); a.getAudioTracks().forEach(t => st.addTrack(t)); cam.mic = a; } catch { toast("Sin micrófono: el video sale sin audio.", 2500); }
  const mime = ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4;codecs=avc1,opus", "video/mp4;codecs=avc1", "video/webm;codecs=vp9,opus", "video/webm"].find(m => MediaRecorder.isTypeSupported(m)) || "";
  const rec = new MediaRecorder(st, mime ? { mimeType: mime, videoBitsPerSecond: 8e6 } : undefined), chunks = [];
  rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  rec.onstop = async () => { if (cam.mic) { cam.mic.getTracks().forEach(t => t.stop()); cam.mic = null; }
    const type = rec.mimeType || "video/webm", blob = new Blob(chunks, { type }), f = new File([blob], "turing-camara-" + stamp() + (type.includes("mp4") ? ".mp4" : ".webm"), { type });
    showResult([f], false, " Grabado en tiempo real a " + rc.width + "×" + rc.height + "."); };
  rec.start(500); cam.rec = rec; cam.recT0 = now(); $("camRec").classList.add("on"); $("rectime").hidden = false;
  cam.recTimer = setInterval(() => { const s = Math.floor((now() - cam.recT0) / 1000); $("rectime").textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); }, 250);
}
cam.recDraw = () => { const rc = cam.recCanvas; rc.getContext("2d").drawImage(E.canvas, 0, 0, rc.width, rc.height); };
function stopRec() { if (!cam.rec) return; cam.rec.stop(); cam.rec = null; clearInterval(cam.recTimer); $("camRec").classList.remove("on"); $("rectime").hidden = true; }

// ---------- exportación ----------
let cancelReq = false, lastResult = null;
function showProg(title) { $("prog").hidden = false; $("progTitle").textContent = title; $("progPct").textContent = "0%"; $("progBar").style.width = "0%"; $("progInfo").textContent = "Preparando…"; }
function setProg(f, info) { $("progPct").textContent = Math.floor(f * 100) + "%"; $("progBar").style.width = (f * 100) + "%"; if (info) $("progInfo").textContent = info; }
function mirrorProg() { const pv = $("progView"), c = E.canvas, k = Math.min(1, 720 / Math.max(c.width, c.height)); pv.width = Math.round(c.width * k); pv.height = Math.round(c.height * k); pv.getContext("2d").drawImage(c, 0, 0, pv.width, pv.height); }
$("progCancel").addEventListener("click", () => { cancelReq = true; $("progTitle").textContent = "Cancelando…"; });
let wl = null; async function wake() { try { if (!wl && navigator.wakeLock) { wl = await navigator.wakeLock.request("screen"); wl.addEventListener("release", () => wl = null); } } catch { } }
const baseName = it => it.name.replace(/\.[^.]+$/, "").replace(/-original$/, "").slice(0, 40);
const toBlob = (c, type, q) => new Promise(r => c.toBlob(r, type, q));
async function renderPhoto(it, name) {
  const [W, H] = outSize(it, G.fmt, G.size); R.reset();
  const st = E.sourceTex(null, it.w, it.h); E.upload(st, it.bitmap);
  const tex = await R.render({ srcTex: st, srcW: it.w, srcH: it.h, view: viewAt(it, 0, G.fmt, G.fps), W, H, stack, t: 0, frame: 0, fps: G.fps, animating: false, sync: true, still: true, ...sigInfo(it, viewAt(it, 0, G.fmt, G.fps), 0, 0, W, H), srcKey: "exp:" + it.id, mapSrc: it.kind === "cam" ? null : it.id, mapT: 0, cutMask: t => cutMaskAt(it, t), cutRev: it.cut ? it.cut.rev : 0, frameKey: "exp", meta: it.meta });
  E.present(tex); const blob = await toBlob(E.canvas, "image/jpeg", 0.95); E.destroy(st); R.reset(); srcKey = null;
  return new File([blob], name || "turing-" + baseName(it) + "-" + stamp() + ".jpg", { type: "image/jpeg" });
}
// video (o foto animada) cuadro por cuadro. kind: final | draft | med
async function renderVideo(it, kind) {
  const isPhoto = it.kind === "img", m = isPhoto ? { speed: 1, blend: 0 } : motionOf(it);
  const fps = kind === "draft" ? 12 : kind === "med" ? 24 : G.fps;
  if (!isPhoto && pickMode(it) && scanLeft(it) && stack.some(l => l.type === "clones" && l.on)) { $("progTitle").textContent = "Detectando objetos elegidos";
    await scanObjs(it, (k, f, q, nn) => setProg(f, "Cuadro " + q + " de " + nn), () => cancelReq); $("progTitle").textContent = kind === "final" ? "Exportando" : "Vista previa renderizada"; }
  if (!isPhoto && analysisNeeded(it, G.fps)) { $("progTitle").textContent = "Analizando movimiento"; await analyze(it, G.fps, video, (f, k, n) => setProg(f, "Cuadro " + k + " de " + n), () => cancelReq); $("progTitle").textContent = kind === "final" ? "Exportando" : "Vista previa renderizada"; }
  let [W, H] = outSize(it, G.fmt, G.size); if (kind !== "final") { const k = Math.min(1, (kind === "draft" ? 360 : 540) / Math.min(W, H)); W = even(W * k); H = even(H * k); }
  const a0 = isPhoto ? 0 : it.trim[0], a1 = isPhoto ? G.pdur : it.trim[1], speed = m.speed, sub = speed > 1 ? m.blend : 0;
  const n = Math.max(1, Math.floor((a1 - a0) / speed * fps + 1e-6)), times = [];
  for (let i = 0; i < n; i++) { const t = a0 + i * speed / fps; times.push(t); for (let j = 1; j <= sub; j++) times.push(Math.min(t + j * speed / fps / (sub + 1), a1 - 0.01)); }
  const crop = cropRect(it, G.fmt), s = isPhoto ? 1 : clamp(W / crop.sw * 1.15, 0.2, 1), dw = even(it.w * s), dh = even(it.h * s);
  const audio = kind === "final" && !isPhoto && speed === 1 && it.info && it.info.at ? { track: it.info.at, start: a0, end: a1 } : null;
  E.canvas.width = W; E.canvas.height = H;
  let warn = ""; const writer = await VideoWriter.create({ canvas: E.canvas, W, H, fps, audio, onWarn: w => warn = w, sync: () => E.finish() });
  if (!isPhoto && !vread() && times.length >= 24 && it.info && it.info.mb && it.info.vt) { const a = E.sourceTex(null, dw, dh), b = E.tex(dw, dh, "rgba8", true); E.live.delete(b); await pickReader(it, times, dw, dh, (fr, rot) => E.uploadFrame(b, fr, rot), c => E.upload(a, c), () => E.finish()); E.destroy(a); E.destroy(b); }
  let direct = !isPhoto && it.info && it.info.mb && it.info.vt && vread() === "gpu"; const mkTex = () => { if (!direct) return E.sourceTex(null, dw, dh); const t = E.tex(dw, dh, "rgba8", true); E.live.delete(t); return t; };
  R.reset(); const texs = Array.from({ length: sub + 1 }, mkTex); let photoTex = null;
  if (isPhoto) { photoTex = E.sourceTex(null, it.w, it.h); E.upload(photoTex, it.bitmap); }
  const t0 = now(); let i = 0, j = 0, group = [];
  const scaleV = v => ({ cx: v.cx * s, cy: v.cy * s, sw: v.sw * s, sh: v.sh * s, angle: v.angle, fill: v.fill, w: v.w && v.w * s, h: v.h && v.h * s });
  const step = async (groupTimes) => {
    const srcT = groupTimes[0], v = viewAt(it, srcT, G.fmt, G.fps), dense = kind === "draft" ? 2 : 1;
    const tex = await R.render({ srcTex: isPhoto ? photoTex : texs[0], srcW: isPhoto ? it.w : dw, srcH: isPhoto ? it.h : dh, view: isPhoto ? v : scaleV(v), W, H, stack, t: i / fps, tSrc: srcT - a0, frame: i, fps,
      animating: true, ...sigInfo(it, v, isPhoto ? 0 : srcT, i / fps, W, H), sync: true, mlEvery: dense, isVideo: !isPhoto, still: false, srcKey: "exp", mapSrc: it.id, mapT: isPhoto ? 0 : srcT, cutMask: t => cutMaskAt(it, t), cutRev: it.cut ? it.cut.rev : 0, frameKey: "exp:" + i, meta: it.meta,
      subframes: groupTimes.slice(1).map((tt, q) => ({ tex: texs[q + 1], view: scaleV(viewAt(it, tt, G.fmt, G.fps)) })),
      pickDets: isPhoto ? null : pickFn(it, srcT), post: isPhoto ? null : (x, w, h) => drawMarker(x, w, h, it, v, srcT, G.fps, markerColor()) });
    E.present(tex); await writer.add(i); if (i % 3 === 0) mirrorProg();
    i++; setProg(i / n, "Cuadro " + i + " de " + n + " · faltan ~" + fmtTime((now() - t0) / i * (n - i)));
  };
  try {
    if (isPhoto) { for (let q = 0; q < n; q++) { if (cancelReq) break; await step([q / fps]); } }
    else { let done = 0; const next = async () => { group.push(times[i * (sub + 1) + j]); j++; if (j === sub + 1) { await step(group); group = []; j = 0; } };
      if (direct) try { for await (const q of readToGpu(it, times, (fr, rot) => E.uploadFrame(texs[j], fr, rot))) { if (cancelReq) break; done = q + 1; await next(); if (i >= n) break; } }
        catch (e) { if (e.encHang) throw e; console.warn("Lectura directa no disponible, sigo con lienzo:", e.message || e); direct = false; if (done < 3) setVread("canvas"); for (let z = 0; z < texs.length; z++) { E.destroy(texs[z]); texs[z] = mkTex(); } done -= j; j = 0; group = []; }
      if (!cancelReq && !direct && i < n) for await (const fr of readFrames(it, times.slice(done), dw, dh, video)) {
      if (cancelReq) break;
      E.upload(texs[j], fr.img); group.push(times[i * (sub + 1) + j]); j++;
      if (j === sub + 1) { await step(group); group = []; j = 0; if (i >= n) break; }
    } }
    if (cancelReq) { await writer.cancel(); return null; }
    const res = await writer.finish();
    const name = "turing-" + baseName(it) + (kind !== "final" ? "-vista" : "") + "-" + stamp() + "." + res.ext;
    return { file: new File([res.blob], name, { type: res.blob.type }), audio: res.audio, warn, frames: i, secs: (now() - t0) / 1000 };
  } finally { for (const t of texs) E.destroy(t); if (photoTex) E.destroy(photoTex); R.reset(); srcKey = null; }
}
async function runExport(list, kind = "final", photoAsVideo = false) {
  if (busy) return; busy = true; cancelReq = false; video.pause(); wake();
  showProg(kind !== "final" ? "Vista previa renderizada" : list.length > 1 ? "Exportando " + list.length + " archivos" : "Exportando");
  const files = []; let note = "";
  try {
    for (let q = 0; q < list.length; q++) {
      const it = list[q]; if (cancelReq) break;
      if (list.length > 1) $("progTitle").textContent = "Exportando " + (q + 1) + " de " + list.length;
      await openItem(it);
      if (it.kind === "img" && !photoAsVideo) { files.push(await renderPhoto(it)); mirrorProg(); setProg((q + 1) / list.length); }
      else { let r; try { r = await renderVideo(it, kind); }
        catch (e) { if (!e.encHang || e.soft || cancelReq) throw e; toast("El codificador de video por hardware se colgó: reintento con el de la CPU (queda guardado para la próxima).", 6000); r = await renderVideo(it, kind); }
        if (!r) break; files.push(r.file);
        note += (r.warn ? " " + r.warn : "") + (!r.audio && kind === "final" && it.kind === "vid" && motionOf(it).speed === 1 && !r.warn ? " Sin audio (el original no tiene, o no se pudo copiar)." : "") +
          " " + r.frames + " cuadros en " + fmtTime(r.secs * 1000) + "."; }
    }
  } catch (e) { if (!cancelReq) { console.error(e); toast("No se pudo exportar: " + (e.message || e), 7000); } }
  $("prog").hidden = true; busy = false; E.trim(); // las texturas del tamaño de exportación ya no hacen falta
  if (cur >= 0) await openItem(items[cur]).catch(() => { }); dirty = true;
  if (cancelReq || !files.length) { if (cancelReq) toast("Cancelado."); return; }
  showResult(files, kind !== "final", note);
}
function showResult(files, preview, note) {
  lastResult = { files, preview }; const m = $("resMedia"); m.innerHTML = "";
  const f = files[files.length - 1], url = URL.createObjectURL(f);
  if (f.type.startsWith("video")) { const v = document.createElement("video"); v.src = url; v.controls = true; v.loop = true; v.autoplay = true; v.playsInline = true; v.muted = !!preview; m.appendChild(v); }
  else { const im = document.createElement("img"); im.src = url; im.alt = "Resultado"; m.appendChild(im); }
  const mb = files.reduce((a, b) => a + b.size, 0) / 1048576;
  $("resTitle").textContent = preview ? "Vista previa" : files.length > 1 ? files.length + " archivos listos" : "Listo";
  $("resInfo").textContent = (preview ? "Baja resolución, sin audio. Si te gusta, exportalo en calidad final. " : "") + (files.length > 1 ? "" : f.name + " · ") + mb.toFixed(1) + " MB." + (note || "");
  $("resFinal").hidden = !preview; $("resShare").hidden = preview || !(navigator.canShare && navigator.canShare({ files })); $("resSave").hidden = !!preview;
  $("result").hidden = false;
}
function download(f) { const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); }
$("resClose").addEventListener("click", () => { $("result").hidden = true; $("resMedia").innerHTML = ""; dirty = true; });
$("resSave").addEventListener("click", () => { for (const f of lastResult.files) download(f); toast("Descargando…"); });
$("resShare").addEventListener("click", async () => { try { await navigator.share({ files: lastResult.files }); } catch (e) { if (e.name !== "AbortError") toast("No se pudo compartir: " + e.message); } });
$("resFinal").addEventListener("click", () => { $("result").hidden = true; $("resMedia").innerHTML = ""; runExport([items[cur]], "final", items[cur].kind === "img"); });
$("expBtn").addEventListener("click", () => {
  const it = item(); if (!it || it.kind === "cam") return;
  if (it.kind === "img" && hasAnim()) return choose("Exportar", "Esta foto tiene capas animadas. ¿Qué querés guardar?", [["Foto", () => runExport([it])], ["Video de " + G.pdur + " s", () => runExport([it], "final", true)], ["Vista previa", () => runExport([it], "draft", true)]]);
  runExport([it]);
});
$("prevDraft").addEventListener("click", () => { const it = item(); if (it) runExport([it], "draft", it.kind === "img"); });
$("prevMed").addEventListener("click", () => { const it = item(); if (it) runExport([it], "med", it.kind === "img"); });
$("applyAll").addEventListener("click", () => runExport(items.slice()));
function choose(title, text, opts) {
  $("choiceTitle").textContent = title; $("choiceText").textContent = text; const a = $("choiceActs"); a.innerHTML = "";
  opts.forEach(([l, fn], k) => { const b = document.createElement("button"); b.className = "act" + (k === 0 ? " pri" : ""); b.textContent = l; b.addEventListener("click", () => { $("choice").hidden = true; fn(); }); a.appendChild(b); });
  const c = document.createElement("button"); c.className = "act ghost"; c.textContent = "Cancelar"; c.addEventListener("click", () => $("choice").hidden = true); a.appendChild(c);
  $("choice").hidden = false;
}

// ---------- ajustes y medición ----------
let gpuNote = "";
async function deviceInfo() {
  const gpu = await ML.gpuAvailable(); gpuNote = gpu ? "" : whyNoWebGPU(E.renderer); if (gpuNote) $("epNote").textContent = gpuNote;
  const rows = [
    ["IA en la placa (WebGPU)", gpu ? "sí" : "no: va por la CPU"], ["WebCodecs (exportar rápido)", hasWebCodecs() ? "sí" : "no (se graba en tiempo real)"],
    ["Núcleos para la IA en CPU", ML.threads() + (self.crossOriginIsolated ? "" : " (falta aislamiento: recargá la página)")],
    ["Placa de video (efectos)", E.renderer || "—"], ["Textura máxima", E.maxTex + " px"], ["Memoria", navigator.deviceMemory ? "~" + navigator.deviceMemory + " GB" : "—"], ["Codificador de video", encHw() === "prefer-software" ? "software (el de hardware se colgó)" : "automático"]];
  $("devInfo").innerHTML = rows.map(([k, v]) => `<span>${k}</span><span>${String(v).replace(/</g, "&lt;")}</span>`).join("");
}
let benchRes = null;
$("benchBtn").addEventListener("click", async () => {
  if (busy) return; busy = true; cancelReq = false; showProg("Midiendo este teléfono"); wake();
  try { benchRes = await runBench({ E, ML, getMB, hasWebCodecs, VERSION }, (f, msg) => setProg(f, msg), () => cancelReq);
    $("benchOut").hidden = false; $("benchOut").textContent = benchText(benchRes); $("benchCopy").hidden = false; $("benchApply").hidden = false; }
  catch (e) { toast("La medición falló: " + e.message, 6000); }
  busy = false; $("prog").hidden = true; R.reset(); srcKey = null; dirty = true; deviceInfo();
});
$("benchCopy").addEventListener("click", async () => { try { await navigator.clipboard.writeText($("benchOut").textContent); toast("Resultados copiados: pegámelos en el chat."); } catch { toast("No se pudo copiar: seleccioná el texto y copialo a mano."); } });
$("benchApply").addEventListener("click", () => { if (!benchRes) return; const r = recommend(benchRes); G.prev = r.prev; autoScale = r.autoScale; if (r.size) G.size = r.size; if (r.vread) setVread(r.vread); ML.settings.ep = G.ep = "auto";
  ML.saveProfile({ ep: r.ep, autoScale: r.autoScale, sortGpu: r.sortGpu }); sortPref.gpu = r.sortGpu; R.reset(); ML.resetModels(); persist(); syncUI(); toast(r.text, 6000); });
$("clearModels").addEventListener("click", async () => { try { await caches.delete("turing-vision-models"); ML.resetModels(); toast("Modelos borrados: se vuelven a bajar cuando haga falta."); } catch { toast("No se pudo borrar la caché."); } });

// ---------- pestañas e interfaz ----------
let activeTab = "looks";
document.querySelectorAll(".tab").forEach(b => b.addEventListener("click", () => { activeTab = b.dataset.tab; if (activeTab === "looks") looksDirty = true; if (activeTab === "settings") deviceInfo(); syncUI(); }));
function syncUI() {
  const it = item(), isVid = it && it.kind === "vid";
  $("tabVideo").hidden = !isVid; if (!isVid && activeTab === "video") activeTab = "looks";
  document.querySelectorAll(".tab").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === activeTab)));
  const editing = !!ED.editMode; menv.fps = G.fps; menv.fmt = G.fmt;
  if (activeTab === "project") drawProject();
  for (const t of ["looks", "layers", "frame", "video", "project", "settings"]) $("panel-" + t).hidden = editing || t !== activeTab;
  $("panel-edit").hidden = !editing; $("edView").hidden = !editing; if (editing) ED.edSync();
  document.querySelectorAll(".look").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.name === lookName)));
  $("camBtn").querySelector(".tx").textContent = mode === "cam" ? "Salir" : "Cámara"; $("camBtn").classList.toggle("on", mode === "cam");
  $("qualBtn").textContent = "Vista: " + QUAL[G.prev]; $("qualBtn").classList.toggle("on", G.prev !== "auto");
  const anim = it && it.kind === "img" && hasAnim();
  $("fsSeekBox").hidden = !isVid; if (fsOn && !item()) fsExit();
  $("playBtn").hidden = !(isVid || anim); $("playBtn").textContent = (isVid ? !video.paused : photoPlay) ? "❚❚" : "▶";
  chipRow($("fmtChips"), FORMATS, () => G.fmt, v => G.fmt = v);
  chipRow($("sizeChips"), [[720, "Liviana (720)"], [1080, "Instagram (1080)"], [2160, "Alta (2160)"]], () => G.size, v => G.size = +v);
  chipRow($("fpsChips"), [[24, "24"], [30, "30"], [60, "60"]], () => G.fps, v => G.fps = +v);
  chipRow($("qualChips"), [["auto", "Auto"], ["fast", "Rápida"], ["normal", "Normal"], ["max", "Máxima"]], () => G.prev, v => G.prev = v);
  chipRow($("bitChips"), [[8, "8 bits"], [16, "16 bits"]], () => G.bits, v => { G.bits = +v; setBits(); R.reset(); });
  $("bitNote").textContent = E.floatRT ? "16 bits evita las bandas en degradados cuando apilás varias correcciones. Usa el doble de memoria: conviene en teléfonos potentes y en la computadora." : "Esta placa de video no permite 16 bits: se usa 8.";
  chipRow($("zresChips"), [["ask", "Fija (botón Afinar)"], ["auto", "Automática"]], () => G.zres, v => { G.zres = v; Z.setAuto(v === "auto"); });
  $("zresNote").innerHTML = G.zres === "auto" ? "Al ampliar, la vista se vuelve a dibujar sola con más píxeles (puede trabar el teléfono con efectos pesados)." : "Al hacer zoom la vista no cambia de resolución, así que se mueve fluida (se ve más pixelada). Cuando quieras nitidez tocá <em>Afinar</em>: dibuja una vez con la resolución del zoom actual. <em>Fit</em> vuelve a la resolución normal.";
  chipRow($("epChips"), [["auto", "Auto"], ["webgpu", "GPU (WebGPU)"], ["wasm", "CPU"]], () => G.ep, v => { G.ep = ML.settings.ep = v; ML.resetModels(); R.reset(); });
  $("epNote").textContent = gpuNote || "Auto usa la GPU si el navegador tiene WebGPU y vuelve a la CPU si falla. Perfil guardado: " + JSON.stringify(ML.profile().ep || {});
  $("photoAnimRow").hidden = !anim; syncPdur();
  if (it) { syncZoom(); const [W, H] = outSize(it, G.fmt, G.size); $("sizeNote").textContent = "Salida: " + W + "×" + H + " px" + (it.kind !== "img" ? " · video hasta 1080p" : "") + ". Metadatos: " + (it.meta && it.meta.date ? fmtDate(it.meta.date) : "sin fecha") + (it.meta && it.meta.gps ? " · " + fmtGps(it.meta.gps) : " · sin GPS") + "."; }
  if (isVid) {
    const m = motionOf(it);
    $("trimA").value = it.trim[0] / it.dur; $("trimB").value = it.trim[1] / it.dur; paintRange($("trimA")); paintRange($("trimB")); $("trimAV").textContent = fmtS(it.trim[0]); $("trimBV").textContent = fmtS(it.trim[1]);
    chipRow($("speedChips"), [[1, "Normal"], [2, "2×"], [4, "4×"], [8, "8×"], [12, "12×"], [16, "16×"]], () => m.speed, v => { m.speed = +v; video.playbackRate = Math.min(16, m.speed); });
    syncBlend(); for (const f of bound) f(); motionNotes(it);
  }
  $("verNote").textContent = "Turing Studio " + VERSION + " · ONNX Runtime " + ML.ORT_VER + (self.crossOriginIsolated ? " · aislamiento activo (IA multinúcleo)" : "");
}

// ---------- proyectos ----------
let proj = null, saveT = 0, saving = null, saveMsg = "", saveAgain = false; // proj: { id, name, created }
const defName = () => { const d = new Date(), z = n => String(n).padStart(2, "0"); return (items[0] ? items[0].name.replace(/\.[^.]+$/, "").slice(0, 24) + " · " : "Proyecto · ") + z(d.getDate()) + "/" + z(d.getMonth() + 1) + " " + z(d.getHours()) + ":" + z(d.getMinutes()); };
function ensureProject() { if (!proj) proj = { id: uid() + uid(), name: defName(), created: Date.now() }; touch(); }
const projState = () => ({ G: { fmt: G.fmt, size: G.size, fps: G.fps, pdur: G.pdur }, stack, lookName, cur: Math.max(0, cur) });
function touch(ms = 1500) { if (!proj) return; clearTimeout(saveT); saveT = setTimeout(saveProject, ms); }
async function saveProject() {
  if (!proj || !items.length) return; if (busy || ED.isRunning()) return touch(2000); if (saving) { saveAgain = true; return saving; }
  const p = proj; saving = (async () => {
    try { const r = await P.save(p, items.slice(), projState()); const d = new Date(r.updated); saveMsg = "Guardado " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0") + "." + (r.missing ? " " + r.missing + (r.missing === 1 ? " archivo no entra acá" : " archivos no entran acá") + ": al volver te va a pedir el original." : ""); }
    catch (e) { console.warn(e); saveMsg = "No se pudo guardar: " + (e && e.name === "QuotaExceededError" ? "no queda espacio en el teléfono." : e.message || e); }
  })(); await saving; saving = null; if ($("projState")) $("projState").textContent = saveMsg; if (saveAgain) { saveAgain = false; touch(300); }
}
addEventListener("pointerup", () => touch()); document.addEventListener("visibilitychange", () => { if (document.hidden && proj) { clearTimeout(saveT); saveProject(); } });
async function clearSession() { if (proj) { clearTimeout(saveT); while (saving) await saving; await saveProject(); } if (mode === "cam") stopCamera(); video.pause(); cur = -1; for (const it of items) { if (it.bitmap) it.bitmap.close(); if (it.url) URL.revokeObjectURL(it.url); } items.length = 0; proj = null; video.removeAttribute("src"); srcKey = null; R.reset(); }
async function loadProject(rec, its) {
  await clearSession(); items.push(...its); proj = { id: rec.id, name: rec.name, created: rec.created || Date.now() };
  for (const k of ["fmt", "size", "fps", "pdur"]) if (rec.G && rec.G[k] != null) G[k] = rec.G[k]; menv.fps = G.fps; menv.fmt = G.fmt;
  stack = fixGroups((rec.stack || []).map(normalizeLayer).filter(Boolean)); lookName = rec.lookName || ""; selId = null; viewGuide = null; hist.length = 0; hist.push(JSON.stringify(stack)); hpos = 0; syncHist(); closeEditor();
  renderStrip(); const i = clamp(rec.cur | 0, 0, items.length - 1), ok = items[i] && items[i].file ? i : items.findIndex(x => x.file); if (ok >= 0) await select(ok); else if (items.length) askLost(items[i], i);
  $("strip").hidden = items.length < 2 && ok >= 0; persist(); changed(true); syncUI();
}
async function openProject(id) { if (busy || ED.editMode) return; try { const { rec, items: its } = await P.open(id); await loadProject(rec, its); toast("Proyecto: " + rec.name, 1800); } catch (e) { console.error(e); toast("No se pudo abrir: " + (e.message || e), 5000); } }
async function importProject(f) { if (busy || ED.editMode) return; try { const { rec, items: its } = await P.fromFile(f); await loadProject(rec, its); await saveProject(); toast("Proyecto importado: " + rec.name, 2500); } catch (e) { console.error(e); toast("No se pudo abrir el proyecto: " + (e.message || e), 6000); } }
// falta la foto o el video (era muy grande para guardarlo, o el proyecto se compartió sin archivos)
function askLost(it, i) { const f = it.lost || {}; choose("Falta un archivo", "Este proyecto usa “" + (f.name || it.name) + "”" + (f.size ? " (" + (f.size / 1048576).toFixed(0) + " MB)" : "") + " y no está guardado acá. Buscalo en el teléfono y sigue todo como estaba: trackeo, recortes y encuadre.", [["Buscar el archivo", () => { relink = { it, i }; $("relink").click(); }]]); }
let relink = null;
$("relink").addEventListener("change", async e => { const f = e.target.files[0]; e.target.value = ""; if (!f || !relink) return; const { it, i } = relink; relink = null; const vid = f.type.startsWith("video") || /\.(mp4|mov|webm|m4v)$/i.test(f.name);
  if (vid !== (it.kind === "vid")) { toast("Ese archivo es " + (vid ? "un video" : "una foto") + " y hacía falta " + (it.kind === "vid" ? "un video." : "una foto."), 4000); return; }
  const same = !it.lost || it.lost.size === f.size; it.file = f; it.stored = null; await select(i); touch(300); toast(same ? "Archivo recuperado." : "Ojo: no es el mismo archivo. El trackeo y los recortes pueden no coincidir.", same ? 1800 : 6000); });
const mb = b => b > 1e9 ? (b / 1073741824).toFixed(1) + " GB" : Math.max(1, Math.round(b / 1048576)) + " MB";
async function drawProject() {
  const nm = $("projName"); if (document.activeElement !== nm) nm.value = proj ? proj.name : ""; $("projBox").hidden = !proj; $("projNone").hidden = !!proj; $("projState").textContent = saveMsg || "Se guarda solo mientras trabajás.";
  let l = []; try { l = await P.list(); } catch (e) { $("projState").textContent = "Este navegador no deja guardar proyectos (¿modo incógnito?)."; }
  const box = $("projList"); box.innerHTML = ""; const tot = l.reduce((a, b) => a + b.bytes, 0); $("projTot").textContent = l.length ? l.length + (l.length === 1 ? " proyecto" : " proyectos") + " · " + mb(tot) : "Todavía no hay proyectos guardados.";
  for (const p of l) { const r = document.createElement("div"); r.className = "lrow proj" + (proj && proj.id === p.id ? " sel" : ""); const d = new Date(p.updated);
    r.innerHTML = '<span class="pth"></span><button class="lmain"><b></b><small></small></button><button class="mv" aria-label="Borrar proyecto">✕</button>'; if (p.thumb && /^data:image\//.test(p.thumb)) r.querySelector(".pth").style.backgroundImage = `url(${p.thumb})`;
    r.querySelector("b").textContent = p.name; r.querySelector("small").textContent = d.toLocaleDateString("es-AR") + " " + d.toTimeString().slice(0, 5) + " · " + p.n + (p.n === 1 ? " archivo" : " archivos") + " · " + mb(p.bytes);
    r.querySelector(".lmain").addEventListener("click", () => { if (!proj || proj.id !== p.id) openProject(p.id); });
    r.querySelector(".mv").addEventListener("click", () => choose("Borrar proyecto", "“" + p.name + "” se borra de este equipo con sus copias de fotos y videos (" + mb(p.bytes) + "). Los originales de tu galería no se tocan.", [["Borrar", async () => { if (proj && proj.id === p.id) { clearTimeout(saveT); while (saving) await saving; proj = null; saveMsg = ""; for (const it of items) { it.stored = null; it.fid = null; } } await P.remove(p.id); drawProject(); showResume(); }]])); box.appendChild(r); }
}
$("projName").addEventListener("input", e => { if (proj) { proj.name = e.target.value.slice(0, 60) || defName(); touch(); } });
$("projNew").addEventListener("click", async () => { if (busy) return; await clearSession(); saveMsg = ""; $("empty").hidden = false; $("expBtn").disabled = true; $("sub").textContent = "Capas para foto, video y cámara"; renderStrip(); activeTab = "looks"; syncUI(); showResume(); });
for (const [id, media] of [["projFull", true], ["projLite", false]]) $(id).addEventListener("click", async () => { if (!proj) return; try { toast("Armando el archivo…", 1500); await saveProject(); const f = await P.toFile({ v: 1, ...proj, items: items.map(P.itemRecord), ...projState() }, items, media); download(new File([f], proj.name.replace(/[^\wáéíóúñÁÉÍÓÚÑ -]+/g, "").trim().replace(/\s+/g, "-") + ".turing", { type: "application/octet-stream" })); toast("Listo: " + mb(f.size) + ". Se abre con Abrir proyecto en otro equipo.", 4500); } catch (e) { console.error(e); toast("No se pudo armar el archivo: " + (e.message || e), 5000); } });
$("projOpen").addEventListener("click", () => $("projFile").click()); $("projFile").addEventListener("change", e => { const f = e.target.files[0]; e.target.value = ""; if (f) importProject(f); });
async function showResume() { try { const l = await P.list(), b = $("emptyResume"); b.hidden = !l.length; $("empty").classList.toggle("has", !!l.length); if (l.length) { b.textContent = "Seguir con " + l[0].name; b.onclick = () => openProject(l[0].id); } } catch { } }

// ---------- compartir desde la galería, service worker ----------
async function takeShared() {
  if (!new URLSearchParams(location.search).has("shared")) return;
  try { const c = await caches.open("turing-studio-shared"), keys = await c.keys(), files = [];
    for (const k of keys) { const r = await c.match(k); const b = await r.blob(); files.push(new File([b], decodeURIComponent(r.headers.get("x-name") || "compartido"), { type: b.type, lastModified: +(r.headers.get("x-modified") || Date.now()) })); await c.delete(k); }
    history.replaceState(null, "", location.pathname); if (files.length) await addFiles(files);
  } catch (e) { console.error(e); }
}
async function initSW() {
  if (!("serviceWorker" in navigator)) return;
  try { await navigator.serviceWorker.register("sw.js"); } catch { return; }
  // el service worker agrega los encabezados que habilitan la IA multinúcleo: hace falta recargar una vez
  if (!self.crossOriginIsolated) { await navigator.serviceWorker.ready;
    if (navigator.serviceWorker.controller && !sessionStorage.getItem("turing-coi")) { sessionStorage.setItem("turing-coi", "1"); location.reload(); }
    else if (!navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener("controllerchange", () => { if (!sessionStorage.getItem("turing-coi")) { sessionStorage.setItem("turing-coi", "1"); location.reload(); } }); }
}
buildLooks(); buildLayers(); syncUI(); syncHist();
initSW().then(takeShared); showResume();
if (/[?&]debug\b/.test(location.search)) window.__studio = { get stack() { return stack; }, set stack(s) { stack = s; changed(true); }, items, E, R, ML, G, get cur() { return cur; }, P, get proj() { return proj; }, saveProject, openProject, importProject, loadProject, clearSession, select, runExport, openEditor, openEdit: ED.openEdit, get editMode() { return ED.editMode; }, applyLook: n => applyLook(allLooks().find(l => l.name === n)), get busy() { return busy; } };

// ---------- escritorio: teclado, arrastrar y soltar, pegar y textos para mouse ----------
const DESK = matchMedia("(hover: hover) and (pointer: fine)").matches;
if (DESK) document.body.classList.add("desk");
const typing = el => !!el && (el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el.tagName === "INPUT" && !/^(range|checkbox|radio|button)$/.test(el.type)));
const shown = id => { const b = $(id); return b && !b.hidden && !b.disabled && b.offsetParent !== null ? b : null; };
const press = id => { const b = shown(id); if (b) b.click(); return !!b; };
function stepVideo(d) { const it = item(); if (!it || it.kind !== "vid") return false; video.pause(); video.currentTime = clamp(video.currentTime + d, 0, it.dur || 0); dirty = true; syncUI(); return true; }
function setOrig(on) { if (showOrig === on || (on && !item())) return; showOrig = on; $("badge").hidden = !on; dirty = true; }
function cutSign(v) { const b = document.querySelector('#edSign [data-v="' + v + '"]'); if (!b || !shown("edCutBox")) return false; b.click(); return true; }
window.addEventListener("keydown", e => {
  if (e.defaultPrevented || e.isComposing || typing(e.target)) return;
  const mod = e.ctrlKey || e.metaKey, k = e.key.length === 1 ? e.key.toLowerCase() : e.key, rng = e.target && e.target.type === "range";
  let ok = false;
  if (!$("result").hidden) ok = k === "Escape" && press("resClose");
  else if (document.body.classList.contains("editing")) {
    if (k === "Escape") ok = press("edDone");
    else if (mod && k === "z" && !e.shiftKey) ok = press("edUndo");
    else if (rng || mod || e.altKey) return;
    else if (k === " ") ok = press("edStop") || press("edPlay");
    else if (k === "ArrowLeft") ok = e.shiftKey ? press("edKeyP") : press("edPrev");
    else if (k === "ArrowRight") ok = e.shiftKey ? press("edKeyN") : press("edNext");
    else if (k === "+" || k === "=") ok = cutSign(1);
    else if (k === "-") ok = cutSign(0);
  } else {
    if (mod && k === "z") ok = press(e.shiftKey ? "redoBtn" : "undoBtn");
    else if (mod && k === "y") ok = press("redoBtn");
    else if (mod && k === "o") { $("files").click(); ok = true; }
    else if (mod && k === "d") { const L = stack.find(l => l.id === selId); if (L) { dupLayer(L); ok = true; } }
    else if (k === "Escape") { if (fsOn) { fsLeave(); ok = true; } else if (selId != null || catalogOpen) { closeEditor(); ok = true; } }
    else if (rng || mod || e.altKey) return;
    else if (k === " ") ok = press("playBtn");
    else if (k === "ArrowLeft" || k === "ArrowRight") ok = stepVideo((k === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 1 : 1 / (G.fps || 30)));
    else if (k === "o") { if (!e.repeat) setOrig(true); ok = true; }
    else if (k === "+" || k === "=") { Z.zoomAt(1.25); ok = true; }
    else if (k === "-") { Z.zoomAt(0.8); ok = true; }
    else if (k === "0") { Z.fit(); ok = true; }
    else if (k === "f") { if (fsOn) fsLeave(); else fsEnter(); ok = true; }
  }
  if (ok) { e.preventDefault(); if (k === " " && document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); }
});
window.addEventListener("keyup", e => { if (e.key.toLowerCase() === "o") setOrig(false); });
window.addEventListener("blur", () => setOrig(false));

// soltar archivos sobre la ventana: fotos y videos se abren; un .json de looks se importa
let dragN = 0;
const hasFiles = e => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
const dropOff = () => { dragN = 0; document.body.classList.remove("dropping"); };
window.addEventListener("dragenter", e => { if (!hasFiles(e)) return; e.preventDefault(); dragN++; document.body.classList.add("dropping"); });
window.addEventListener("dragover", e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; });
window.addEventListener("dragleave", e => { if (hasFiles(e) && --dragN <= 0) dropOff(); });
window.addEventListener("drop", e => {
  if (!hasFiles(e)) return; e.preventDefault(); dropOff();
  const fl = [...e.dataTransfer.files]; if (!fl.length) return;
  if (ED.editMode) { toast("Cerrá el editor para abrir otros archivos."); return; }
  const js = fl.filter(f => /\.json$/i.test(f.name) || f.type === "application/json");
  if (js.length) { const dt = new DataTransfer(); dt.items.add(js[0]); $("looksFile").files = dt.files; $("looksFile").dispatchEvent(new Event("change")); }
  if (js.length < fl.length) addFiles(fl.filter(f => !js.includes(f)));
});
// pegar una imagen copiada (Ctrl+V)
window.addEventListener("paste", e => {
  if (typing(e.target) || ED.editMode || !e.clipboardData) return;
  const fl = [...e.clipboardData.files].filter(f => /^(image|video)\//.test(f.type)); if (!fl.length) return;
  e.preventDefault(); addFiles(fl.map((f, i) => new File([f], "pegado-" + stamp() + (i ? "-" + i : "") + "." + ((f.type.split("/")[1] || "png").replace("jpeg", "jpg")), { type: f.type })));
});

// textos: en una computadora no se toca la pantalla, se hace clic
if (DESK) {
  const L = "a-zA-ZáéíóúñÁÉÍÓÚÑ", w = s => new RegExp("(?<![" + L + "])" + s + "(?![" + L + "])", "g");
  const RULES = [[/Mantené apretado para ver/g, "Mantené apretado el clic (o la tecla O) para ver"], [w("Tocar un"), "Hacer clic en un"], [w("Al tocar"), "Al hacer clic"],
    [w("tocando"), "haciendo clic en"], [w("tocalo"), "hacé clic en él"], [w("Tocá"), "Hacé clic en"], [w("tocá"), "hacé clic en"], [w("tocás"), "hacés clic en"],
    [w("toques"), "clics"], [w("toque"), "clic"],
    [w("Este teléfono"), "Esta computadora"], [w("este teléfono"), "esta computadora"], [w("El teléfono"), "La computadora"], [w("el teléfono"), "la computadora"], [w("tu teléfono"), "tu computadora"]];
  const fix = n => { const s = n.nodeValue; if (!s || !/[Tt]oc|toque|apretado|teléfono/.test(s)) return; let t = s; for (const [a, b] of RULES) t = t.replace(a, b); if (t !== s) n.nodeValue = t; };
  const walk = root => { if (root.nodeType === 3) return fix(root); const it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); for (let n; (n = it.nextNode());) fix(n); };
  walk(document.body);
  new MutationObserver(ms => { for (const m of ms) { if (m.type === "characterData") fix(m.target); else m.addedNodes.forEach(walk); } }).observe(document.body, { subtree: true, childList: true, characterData: true });
}
