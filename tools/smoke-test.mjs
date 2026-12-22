// Prueba rápida de las apps en Chromium (Playwright): carga cada página, recorre lo principal de Turing Studio
// (la versión nueva en /studio/ y la anterior en /studio/v1.html) con una foto y un video generados en el navegador, y falla si hay errores de JavaScript.
//
// Uso (desde la raíz del repo):
//   node tools/smoke-test.mjs              → usa los CDN (necesita acceso a cdn.jsdelivr.net)
//   node tools/smoke-test.mjs --local      → sirve ONNX Runtime, Mediabunny y mp4-muxer desde tools/.cache (ver README, "Pruebas")
// Las capturas quedan en tools/.cache/shots/.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE = path.join(ROOT, "tools/.cache");
const SHOTS = path.join(CACHE, "shots");
const LOCAL = process.argv.includes("--local");
fs.mkdirSync(SHOTS, { recursive: true });

let chromium;
try { ({ chromium } = await import("playwright")); }
catch { ({ chromium } = createRequire("/opt/node-tools/node_modules/")("playwright")); } // instalación global de los entornos en la nube

// servidor estático mínimo sobre la raíz del repo
const TYPES = { ".html":"text/html", ".js":"text/javascript", ".mjs":"text/javascript", ".json":"application/json", ".webmanifest":"application/manifest+json",
  ".png":"image/png", ".onnx":"application/octet-stream", ".wasm":"application/wasm", ".css":"text/css" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, acceptDownloads: true, serviceWorkers: "block", permissions: ["camera", "microphone"] });
const errors = [];
const fail = (where, msg) => { errors.push(`${where}: ${msg}`); console.log(`  ✗ ${where}: ${msg}`); };
await ctx.route("https://fonts.googleapis.com/**", r => r.fulfill({ status: 200, body: "", contentType: "text/css" }));
if (LOCAL) {
  const need = ["onnxruntime-web-1.20.1/dist", "onnxruntime-web-1.29.0/dist", "mediabunny-1.66.1/dist/bundles", "mp4-muxer-5.1.3/build/mp4-muxer.js"].map(x => path.join(CACHE, x));
  if (!need.every(f => fs.existsSync(f))) { console.error("Falta tools/.cache: ver README, sección Pruebas.\n" + need.filter(f => !fs.existsSync(f)).join("\n")); process.exit(2); }
  // cada app pide su versión: onnxruntime-web@1.20.1 (YOLO, Vision, Studio v1) y @1.29.0 (Studio v2)
  await ctx.route("https://cdn.jsdelivr.net/npm/onnxruntime-web@*/**", r => { const u = new URL(r.request().url()), ver = u.pathname.match(/@([\d.]+)\//)[1];
    const f = path.join(CACHE, "onnxruntime-web-" + ver, "dist", path.basename(u.pathname));
    r.fulfill({ status: 200, body: fs.readFileSync(f), headers: { "content-type": f.endsWith(".wasm") ? "application/wasm" : "text/javascript", "access-control-allow-origin": "*" } }); });
  await ctx.route("https://cdn.jsdelivr.net/npm/mediabunny@*/**", r => r.fulfill({ status: 200, body: fs.readFileSync(path.join(need[2], path.basename(new URL(r.request().url()).pathname))), headers: { "content-type": "text/javascript", "access-control-allow-origin": "*" } }));
  await ctx.route("https://cdn.jsdelivr.net/npm/mp4-muxer**", r => r.fulfill({ status: 200, body: fs.readFileSync(need[3]), contentType: "text/javascript" }));
}
async function open(where, url) {
  const page = await ctx.newPage();
  page.on("pageerror", e => fail(where, e.message));
  page.on("console", m => { if (m.type() === "error" && !/GPU stall|favicon|WebGPU|No available adapters/i.test(m.text())) fail(where, "console: " + m.text()); });
  await page.goto(BASE + url);
  return page;
}
const step = s => console.log("· " + s);

// --- páginas que solo se cargan ---
for (const [name, url, ready] of [["Feedback", "/", null], ["YOLO", "/yolo/", () => document.getElementById("load").hidden], ["Vision", "/vision/", null]]) {
  step(`${name}: carga`);
  const p = await open(name, url);
  if (ready) await p.waitForFunction(ready, null, { timeout: 120000 }).catch(() => fail(name, "el modelo no terminó de cargar"));
  await p.waitForTimeout(1500); await p.screenshot({ path: path.join(SHOTS, `${name.toLowerCase()}.png`) }); await p.close();
}

// --- Studio ---
const page = await open("Studio", "/studio/v1.html");
const shot = n => page.screenshot({ path: path.join(SHOTS, `studio-${n}.png`) });
// foto y video generados en el navegador (formas que se mueven, para que haya manchas y movimiento de cámara)
const media = await page.evaluate(async () => {
  const c = document.createElement("canvas"); c.width = 720; c.height = 960; const x = c.getContext("2d");
  const scene = (t) => { const g = x.createLinearGradient(0, 0, 720, 960); g.addColorStop(0, "#2b4a6f"); g.addColorStop(1, "#e8b06a"); x.fillStyle = g; x.fillRect(0, 0, 720, 960);
    for (let i = 0; i < 40; i++) { x.fillStyle = `hsl(${i * 37 % 360},60%,${30 + i % 5 * 10}%)`; x.fillRect((i * 97 + Math.sin(t * 3 + i) * 6) % 700, (i * 53) % 940, 30 + i % 4 * 12, 20 + i % 3 * 15); }
    x.fillStyle = "#fff"; x.beginPath(); x.arc(120 + t * 200, 480, 60, 0, 7); x.fill(); x.fillStyle = "#ff3070"; x.fillRect(500 - t * 120, 250, 90, 90); };
  scene(0.3);
  const img = await new Promise(r => c.toBlob(b => b.arrayBuffer().then(a => r([...new Uint8Array(a)])), "image/jpeg", 0.9));
  const st = c.captureStream(30), rec = new MediaRecorder(st, { mimeType: "video/webm;codecs=vp8" }), ch = []; rec.ondataavailable = e => ch.push(e.data);
  rec.start(); const t0 = performance.now();
  await new Promise(res => { const f = () => { const t = (performance.now() - t0) / 1000; scene(t); if (t < 2.2) requestAnimationFrame(f); else res(); }; f(); });
  rec.stop(); await new Promise(r => rec.onstop = r);
  return { img, vid: [...new Uint8Array(await new Blob(ch).arrayBuffer())] };
});
await page.setInputFiles("#files", [
  { name: "prueba.jpg", mimeType: "image/jpeg", buffer: Buffer.from(media.img) },
  { name: "prueba.webm", mimeType: "video/webm", buffer: Buffer.from(media.vid) }]);
await page.waitForTimeout(2500);
const looks = await page.$$eval(".look span", e => e.map(x => x.textContent));
step(`Studio: ${looks.length} looks (${looks.join(", ")})`);
for (let i = 1; i <= looks.length; i++) { await page.click(`.look:nth-child(${i})`); await page.waitForTimeout(120); }
await shot("looks");
step("Studio: capas y manchas");
await page.click(".tab[data-tab=layers]");
await page.click('[data-on="blobs"]');
for (const src of ["bright", "dark", "range", "color", "sat", "edges", "motion"]) await page.click(`[data-chips="blobs.src"] .chip[data-v="${src}"]`);
for (const f of ["invert", "pixel", "tint", "blur", "glitch", "zoom", "spot", "none"]) await page.click(`[data-chips="blobs.fill"] .chip[data-v="${f}"]`);
await shot("layers");
await page.click('[data-on="sort"]'); await page.waitForTimeout(300); await page.click('[data-on="sort"]');
step("Studio: exportar foto");
await page.click("#expBtn"); await page.waitForSelector("#result:not([hidden])", { timeout: 60000 });
console.log("  " + await page.textContent("#resInfo")); await page.click("#resClose");
step("Studio: editor de punto y de objetos");
await page.click(".strip .thumb:nth-child(2)"); await page.waitForTimeout(1500);
await page.click(".tab[data-tab=layers]"); await page.click("#pickBtn"); await page.waitForTimeout(600);
const vb = await page.locator("#view").boundingBox(); await page.mouse.click(vb.x + vb.width / 2, vb.y + vb.height / 2);
await page.click("#edFwd"); await page.waitForSelector("#edFwd:visible", { timeout: 60000 }); await page.waitForTimeout(300);
console.log("  " + await page.textContent("#edNote")); await shot("editor-punto");
await page.click("#edCutF"); await page.click("#edUndo"); await page.click("#edDone"); await page.waitForSelector("#panel-edit", { state: "hidden" });
await page.click('[data-m="lock"]'); await page.click('[data-mchips="lockFill"] .chip[data-v="blur"]'); await page.waitForTimeout(200); await page.click('[data-mchips="lockFill"] .chip[data-v="mirror"]'); await page.waitForTimeout(200); await shot("clavado");
await page.click('[data-m="lock"]'); await page.click("#clearPt"); await page.click('[data-on="clones"]'); await page.click("#objsBtn");
await page.waitForFunction(() => /detectad/i.test(document.getElementById("edNote").textContent), null, { timeout: 120000 }).catch(() => fail("Studio", "el editor de objetos no detectó"));
console.log("  " + await page.textContent("#edNote")); await shot("editor-objetos");
await page.click("#edDone"); await page.waitForSelector("#panel-edit", { state: "hidden" }); await page.click('[data-on="clones"]');
step("Studio: efectos de tiempo");
await page.evaluate(() => document.querySelectorAll("#timeBox .layer").forEach(l => l.dataset.open = "true"));
for (const k of ["motion", "slit", "tdisp", "trails"]) await page.click(`[data-on="${k}"]`);
await page.click('[data-chips="tdisp.by"] .chip[data-v="motion"]');
for (const [k, vs] of [["motion.ref", ["bg", "first", "ago"]], ["motion.view", ["mask", "now", "none", "accum"]], ["motion.bg", ["still", "black"]], ["slit.mode", ["slit", "map"]], ["trails.mode", ["long", "light", "max", "min", "move"]], ["trails.mask", ["still", "motion"]]])
  for (const v of vs) { await page.click(`[data-chips="${k}"] .chip[data-v="${v}"]`); await page.waitForTimeout(150); }
await shot("tiempo");
step("Studio: video con estabilizar + hyperlapse 2× + Vigilancia");
await page.click(".strip .thumb:nth-child(2)"); await page.waitForTimeout(1500);
await page.click(".tab[data-tab=looks]"); await page.click(`.look:nth-child(${looks.indexOf("Vigilancia") + 1})`);
await page.click(".tab[data-tab=layers]"); await page.click('[data-m="stab"]'); await page.click('[data-m="speedOn"]'); await page.click('[data-mchips="speedV"] .chip[data-v="2"]');
const t0 = Date.now();
await page.click("#expBtn");
await page.waitForSelector("#result:not([hidden])", { timeout: 600000 }).catch(() => fail("Studio", "la exportación de video no terminó"));
console.log(`  ${await page.textContent("#resInfo")} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
await shot("video-result");
await page.click("#resClose");

// --- Studio v2 ---
{
const page = await open("Studio v2", "/studio/?debug");
const shot = n => page.screenshot({ path: path.join(SHOTS, `studio-v2-${n}.png`) });
await page.setInputFiles("#files", [
  { name: "prueba.jpg", mimeType: "image/jpeg", buffer: Buffer.from(media.img) },
  { name: "prueba.webm", mimeType: "video/webm", buffer: Buffer.from(media.vid) }]);
await page.waitForTimeout(2500);
const ok = (cond, msg) => { if (!cond) fail("Studio v2", msg); };
const looks = await page.$$eval(".look span", e => e.map(x => x.textContent));
step(`Studio v2: ${looks.length} looks`);
for (let i = 1; i <= looks.length; i++) { await page.click(`.look:nth-child(${i})`); await page.waitForTimeout(150); }
await shot("looks");
step("Studio v2: capas (Profundidad como guía → Pixel sorting guiado)");
await page.click(`.look:nth-child(${looks.indexOf("Sorting de profundidad") + 1})`);
await page.click(".tab[data-tab=layers]");
await page.waitForFunction(() => /lista|error/.test(document.getElementById("mlstat").textContent), null, { timeout: 180000 }).catch(() => fail("Studio v2", "la profundidad no terminó de cargar"));
ok(!/error/.test(await page.textContent("#mlstat")), "error de la IA: " + await page.textContent("#mlstat"));
const names = () => page.$$eval("#layerList .lrow b", e => e.map(x => x.textContent));
const before = await names(); step("  capas: " + before.join(" > "));
ok(before[0] === "Profundidad" && (await page.textContent("#layerList .lrow:nth-child(2) small")).includes("usa Profundidad"), "el sorting no usa la guía de profundidad");
await shot("layers");
step("Studio v2: glitch invisible como guía, duplicar, reordenar, deshacer");
await page.click("#addLayer"); await page.click(".catitem:has-text('Glitch')");
await page.click("#layerEditor .chip.guide:has-text('Solo guía')");
await page.click("#layerEditor [data-a=back]");
const n0 = (await names()).length;
await page.click("#layerList .lrow:nth-child(2) .lmain"); await page.click("#layerEditor button:has-text('Duplicar')"); await page.click("#layerEditor [data-a=back]");
ok((await names()).length === n0 + 1, "duplicar no agregó una capa");
const b1 = await names(); await page.click("#layerList .lrow:nth-child(3) .up"); const b2 = await names();
ok(b2[1] === b1[2] && b2[2] === b1[1], "subir no reordenó");
await page.click("#undoBtn"); ok(JSON.stringify(await names()) === JSON.stringify(b1), "deshacer no volvió atrás");
await page.click("#redoBtn");
await shot("layers-edit");
step("Studio v2: exportar foto");
await page.click(".strip .thumb:nth-child(1)"); await page.waitForTimeout(800);
await page.click("#expBtn");
if (!(await page.isHidden("#choice"))) await page.click("#choiceActs button:nth-child(1)"); // si hay capas animadas, elige Foto
await page.waitForSelector("#result:not([hidden])", { timeout: 120000 }).catch(() => fail("Studio v2", "la foto no se exportó"));
console.log("  " + await page.textContent("#resInfo")); await page.click("#resClose");
step("Studio v2: editor de punto, clavado con relleno y editor de objetos");
await page.click(".strip .thumb:nth-child(2)"); await page.waitForTimeout(1500);
await page.click(".tab[data-tab=video]"); await page.click("#pickBtn"); await page.waitForTimeout(600);
{ const vb = await page.locator("#edView").boundingBox(); await page.mouse.click(vb.x + vb.width / 2, vb.y + vb.height / 2); }
await page.click("#edFwd"); await page.waitForSelector("#edFwd:visible", { timeout: 60000 }); await page.waitForTimeout(300);
console.log("  " + await page.textContent("#edNote")); await shot("editor-punto");
await page.click("#edCutF"); await page.click("#edUndo"); await page.click("#edDone"); await page.waitForSelector("#panel-edit", { state: "hidden" });
ok(/trackeado/.test(await page.textContent("#ptState")), "no quedó el punto trackeado: " + await page.textContent("#ptState"));
await page.click('#panel-video [data-m="lock"]');
for (const v of ["blur", "black", "mirror"]) { await page.click(`[data-mchips="lockFill"] .chip[data-v="${v}"]`); await page.waitForTimeout(250); }
console.log("  " + await page.textContent("#lockNote")); await shot("clavado");
await page.click('#panel-video [data-m="lock"]'); await page.click("#clearPt");
await page.click("#objsBtn");
await page.waitForFunction(() => /detectad/i.test(document.getElementById("edNote").textContent), null, { timeout: 180000 }).catch(() => fail("Studio v2", "el editor de objetos no detectó"));
console.log("  " + await page.textContent("#edNote")); await shot("editor-objetos");
await page.click("#edDone"); await page.waitForSelector("#panel-edit", { state: "hidden" });
ok((await names()).includes("Clones"), "el editor de objetos no agregó la capa Clones");
step("Studio v2: recorte tocando la imagen (MobileSAM), trackeo y cortes");
await page.evaluate(() => window.__studio.openEdit("cut")); await page.waitForSelector("#edCutBox:visible");
{ const vb = await page.locator("#edView").boundingBox(); await page.mouse.click(vb.x + vb.width / 2, vb.y + vb.height / 2); }
await page.waitForFunction(() => /Keyframe/.test(document.getElementById("edNote").textContent), null, { timeout: 240000 }).catch(() => fail("Studio v2", "el recorte no respondió al toque"));
console.log("  " + await page.textContent("#edNote"));
await page.click("#edFwd"); await page.waitForTimeout(8000); if (await page.locator("#edStop").isVisible()) await page.click("#edStop");
await page.waitForSelector("#edFwd:visible", { timeout: 120000 }); console.log("  " + await page.textContent("#edNote")); await shot("editor-recorte");
await page.click("#edCutF"); await page.click("#edUndo"); await page.click("#edDone"); await page.waitForSelector("#panel-edit", { state: "hidden" });
ok(await page.evaluate(() => { const it = window.__studio.items.find(i => i.cut); return !!(it && it.cut.fr.size); }), "no quedó el recorte guardado");
step("Studio v2: efectos de tiempo y de profundidad");
await page.click(".tab[data-tab=looks]");
for (const n of ["Slit-scan", "Tiempo profundo", "Solo lo que se mueve", "Larga exposición", "Estelas de luz", "Derretido", "Curvas de nivel"]) {
  ok(looks.includes(n), "falta el look " + n); await page.click(`.look:nth-child(${looks.indexOf(n) + 1})`); await page.waitForTimeout(600); }
await page.evaluate(async () => { const S = window.__studio, w = ms => new Promise(r => setTimeout(r, ms)), s = S.stack, d = s.find(l => l.type === "depthfx");
  for (const fx of ["fog", "focus", "lines", "map", "cut", "relief", "scan"]) { d.p.fx = fx; S.stack = s; await w(300); } });
await page.click(`.look:nth-child(${looks.indexOf("Solo lo que se mueve") + 1})`);
await page.evaluate(async () => { const S = window.__studio, w = ms => new Promise(r => setTimeout(r, ms)), s = S.stack, m = s.find(l => l.type === "onlymove");
  for (const [k, vs] of [["ref", ["bg", "first", "ago"]], ["view", ["mask", "now", "accum"]], ["bg", ["still", "white", "video", "black"]], ["mix", ["light", "dark", "normal"]]]) for (const v of vs) { m.p[k] = v; S.stack = s; await w(250); } });
await page.click(`.look:nth-child(${looks.indexOf("Estelas de luz") + 1})`);
await page.evaluate(async () => { const S = window.__studio, w = ms => new Promise(r => setTimeout(r, ms)), s = S.stack, t = s.find(l => l.type === "trails");
  for (const v of ["move", "long", "max", "min", "light"]) { t.p.mode = v; S.stack = s; await w(300); } t.p.inf = true; S.stack = s; await w(300); });
await shot("tiempo");
await page.click(`.look:nth-child(${looks.indexOf("Slit-scan") + 1})`); await page.click(".tab[data-tab=video]"); await page.click("#prevDraft");
await page.waitForSelector("#result:not([hidden])", { timeout: 300000 }).catch(() => fail("Studio v2", "la vista previa con slit-scan no terminó"));
console.log("  slit-scan: " + await page.textContent("#resInfo")); await shot("slitscan-result"); await page.click("#resClose");
step("Studio v2: 30 capas, una sola detección compartida y memoria liberada al borrar una capa");
{ const q = await page.evaluate(async () => { const C = await import("/studio/js/catalog.js"), S = window.__studio, N = C.newLayer, it = S.items.find(i => i.kind === "vid"), tr = it.trim, back = S.stack, r = {}, done = () => { const ok = !document.getElementById("result").hidden; document.getElementById("resClose").click(); return ok; };
    it.trim = [0, 0.4]; S.stack = Array.from({ length: 30 }, () => N("grade")); await S.runExport([it], "draft"); r.many = done();
    S.stack = [N("g_seg", { p: { cache: false } }), N("clones")]; { let k = -1; while (k !== S.ML.calls.seg) { k = S.ML.calls.seg; await new Promise(z => setTimeout(z, 2000)); } } /* que termine antes la vista previa */ const c = S.ML.calls.seg; await S.runExport([it], "final"); r.seg = S.ML.calls.seg - c; r.n = Math.floor(0.4 * S.G.fps + 1e-6); done();
    S.stack = [N("grade")]; await new Promise(z => setTimeout(z, 800)); r.states = S.R.st.size; it.trim = tr; S.stack = back; return r; });
  ok(q.many, "con 30 capas no exporta"); ok(q.seg <= q.n, `Personas y Clones detectan por separado: ${q.seg} en ${q.n} cuadros`); ok(q.states <= 1, "quedaron estados de capas borradas: " + q.states); }
step("Studio v2: todas las opciones de los efectos de 3.2");
{ const q = await page.evaluate(async () => { const C = await import("/studio/js/catalog.js"), { Renderer } = await import("/studio/js/render.js"), S = window.__studio, E = S.E, R = new Renderer(E), N = C.newLayer, W = 96, H = 120, out = []; let n = 0;
    const T = [0, 1, 2].map(k => { const c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d"); x.fillStyle = "#357"; x.fillRect(0, 0, W, H); x.fillStyle = "#fe8"; x.fillRect(20 + k * 6, 30, 30, 40); const t = E.sourceTex(null, W, H); E.upload(t, c); return t; });
    for (const type of ["dither", "risosep", "curves", "lut", "fieldsort", "displace", "glitch", "particles", "blobs", "mblur", "datamosh", "g_flow", "g_light", "slitscan", "tdisp", "trails"]) for (const d of C.DEFS[type].params) if (d.t === "c") for (const o of d.opts.map(z => Array.isArray(z) ? z[0] : z)) { const g = N("g_edges"), l = N(type), base = type === "blobs" && d.k !== "src" ? { src: "bright", thr: 0.5 } : type === "dither" && d.k === "pal" ? { colmode: "pal" } : {}; Object.assign(l.p, base, { [d.k]: o }); if ("g" in l.p) l.p.g = g.id; n++;
      try { R.reset(); let t; for (let i = 0; i < 3; i++) t = await R.render({ srcTex: T[i], srcW: W, srcH: H, view: { cx: W / 2, cy: H / 2, sw: W, sh: H, angle: 0 }, W, H, stack: [g, l], t: i / 30, tSrc: i / 30, frame: i, fps: 30, animating: true, sync: true, isVideo: true, still: false, srcKey: "z", mapSrc: null, frameKey: "z" + i, meta: {} }); const px = E.read(t); if (px[3] !== 255 && px[3] !== undefined && px[3] < 250) out.push(type + "." + d.k + "=" + o + " transparente"); } catch (e) { out.push(type + "." + d.k + "=" + o + ": " + e.message); } }
    R.reset(); return { n, out, bad: E.bad ? [...E.bad] : [] }; }); console.log("  " + q.n + " combinaciones"); ok(!q.out.length && !q.bad.length, "efectos con error: " + q.out.concat(q.bad).slice(0, 6).join(" | ")); }
step("Studio v2: señales, entradas, grupos y capas unidas");
{ const q = await page.evaluate(async () => { const C = await import("/studio/js/catalog.js"), Sg = await import("/studio/js/signals.js"), G = await import("/studio/js/groups.js"), E = window.__studio.E, r = {}, bad = [];
    r.norm = C.lookStack("Tramado por distancia").map(C.normalizeLayer).filter(Boolean).length; r.n = 0;
    for (const t in C.DEFS) for (const k of Sg.mapKeys(t)) { r.n++; if (!E.ensure(t + "~" + k)) bad.push(t + "." + k); } r.bad = bad.join(" "); r.fus = E.ensure("fus:grade,vignette,grain,grade");
    const st = [C.newLayer("group"), C.newLayer("grade"), C.newLayer("grain"), C.newLayer("blur")]; st[1].grp = st[2].grp = st[0].id; G.moveRow(st, 0, 3); r.grp = st.map(l => l.type).join(); r.len = G.blockLen(st, 1); return r; });
  ok(q.norm === 5, "normalizar una pila guardada pierde capas"); ok(!q.bad && q.n > 60, "controles con mapa que no compilan: " + q.bad); ok(q.fus, "no compila la unión de capas"); ok(q.grp === "blur,group,grade,grain" && q.len === 3, "mover un grupo lo rompe: " + q.grp); }
for (const n of ["Tramado por distancia", "Túnel"]) { await page.click(".tab[data-tab=looks]"); await page.click(`.look:nth-child(${looks.indexOf(n) + 1})`); await page.waitForTimeout(1500); }
step("Studio v2: guardar el proyecto, recargar y seguir");
{ const a = await page.evaluate(async () => { await __studio.saveProject(); return { n: __studio.items.length, s: __studio.stack.map(l => l.type).join() }; });
  await page.reload(); await page.waitForFunction(() => window.__studio); await page.click("#emptyResume"); await page.waitForFunction(() => __studio.cur >= 0, null, { timeout: 60000 }).catch(() => fail("Studio v2", "el proyecto no se reabrió")); await page.waitForTimeout(800);
  const b = await page.evaluate(() => ({ n: __studio.items.length, s: __studio.stack.map(l => l.type).join(), cut: __studio.items.some(i => i.cut && i.cut.fr.size) })); ok(a.n === b.n && a.s === b.s, "el proyecto volvió distinto: " + JSON.stringify([a, b])); ok(b.cut, "se perdió el recorte al reabrir"); }
step("Studio v2: video con look Vigilancia, estabilizar y hyperlapse 2×");
await page.click(".strip .thumb:nth-child(2)"); await page.waitForTimeout(1500);
await page.click(".tab[data-tab=looks]"); await page.click(`.look:nth-child(${looks.indexOf("Vigilancia") + 1})`);
await page.click(".tab[data-tab=video]"); await page.click('#panel-video [data-m="stab"]'); await page.click('#speedChips .chip[data-v="2"]');
await page.click("#prevDraft");
await page.waitForSelector("#result:not([hidden])", { timeout: 300000 }).catch(() => fail("Studio v2", "la vista previa borrador no terminó"));
console.log("  borrador: " + await page.textContent("#resInfo")); await page.click("#resClose");
let t0 = Date.now(); await page.click("#expBtn");
await page.waitForSelector("#result:not([hidden])", { timeout: 600000 }).catch(() => fail("Studio v2", "la exportación de video no terminó"));
console.log(`  ${await page.textContent("#resInfo")} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
await shot("video-result"); await page.click("#resClose");
step("Studio v2: cámara en vivo (simulada): foto y video");
await page.click("#camBtn"); await page.waitForTimeout(2500); await shot("camera");
await page.click("#shutter"); await page.waitForSelector("#result:not([hidden])", { timeout: 60000 }).catch(() => fail("Studio v2", "la foto de la cámara no salió"));
await page.click("#resClose");
await page.click("#camRec"); await page.waitForTimeout(1500); await page.click("#camRec");
await page.waitForSelector("#result:not([hidden])", { timeout: 30000 }).catch(() => fail("Studio v2", "la grabación de la cámara no salió"));
console.log("  " + await page.textContent("#resInfo")); await page.click("#resClose"); await page.click("#camExit");
step("Studio v2: ajustes");
await page.click(".tab[data-tab=settings]"); await page.waitForTimeout(800);
ok((await page.textContent("#devInfo")).includes("WebCodecs"), "falta la información del teléfono");
await shot("settings");

await page.close();
}

await browser.close(); server.close();
console.log(errors.length ? `\n${errors.length} problema(s).` : "\nTodo bien: sin errores.");
process.exit(errors.length ? 1 : 0);
