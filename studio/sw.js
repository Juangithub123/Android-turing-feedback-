/* Turing Studio: service worker.
   1) Recibe fotos y videos compartidos desde la galería (Web Share Target): Android manda un POST multipart a ./share;
      se guardan en la caché y se abre la app con ?shared.
   2) Agrega a Studio los encabezados de aislamiento entre orígenes (COOP same-origin + COEP credentialless).
      GitHub Pages no deja configurarlos, y sin ellos la IA en CPU usa un solo núcleo (medido: profundidad 875 ms con
      1 hilo contra ~320 ms con 4). A la versión anterior (v1.html) no se le agregan: carga ONNX Runtime de otra forma.
   3) Guarda la app y las librerías del CDN (versiones fijas) para abrir rápido y funcionar sin conexión.
      Los modelos los guarda la propia app en otra caché ("turing-vision-models"). */
const SHARE_CACHE = "turing-studio-shared";
const SHELL = "turing-studio-shell-v3.2.0";
const LIBS = "turing-studio-libs-v1";
const SHELL_FILES = ["./", "index.html", "fx.js", "v1.html", "manifest.webmanifest", "icon-192.png", "icon-512.png",
  "js/app.js", "js/util.js", "js/catalog.js", "js/shaders.js", "js/engine.js", "js/render.js", "js/cpu.js", "js/ml.js", "js/media.js", "js/motion.js", "js/bench.js", "js/editor.js", "js/objects.js", "js/cutout.js", "js/gpusort.js", "js/isf.js", "js/isfx.js", "js/zoom.js", "js/touchui.js", "js/device.js", "js/frames.js", "js/signals.js", "js/groups.js", "js/flow.js", "js/inks.js", "js/projects.js"];

self.addEventListener("install", e => {
  self.skipWaiting();
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES)).catch(() => { }));
});
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("turing-studio-shell-") && k !== SHELL) await caches.delete(k);
  await self.clients.claim();
})()));

const NOT_ISOLATED = /\/v1\.html$/;
function isolate(req, res) {
  if (!res || res.status === 0 || res.type === "opaque" || req.destination !== "document" || NOT_ISOLATED.test(new URL(req.url).pathname)) return res;
  const h = new Headers(res.headers);
  h.set("Cross-Origin-Embedder-Policy", "credentialless");
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}
// red primero (para tener siempre la última versión), caché si no hay conexión
async function networkFirst(req) {
  const c = await caches.open(SHELL);
  try {
    // "no-cache": pregunta siempre si cambió (casi no gasta datos); si no, al actualizar podían mezclarse archivos de dos versiones
    const res = await fetch(req.mode === "navigate" ? req : new Request(req, { cache: "no-cache" }));
    if (res.ok && res.type === "basic") c.put(req, res.clone()).catch(() => { });
    return isolate(req, res);
  } catch (err) {
    const hit = await c.match(req, { ignoreSearch: req.mode === "navigate" }) || (req.mode === "navigate" ? await c.match("index.html") : null);
    if (hit) return isolate(req, hit);
    throw err;
  }
}
// librerías con versión fija en la URL: no cambian nunca, caché primero
async function cacheFirst(req) {
  const c = await caches.open(LIBS), hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.type === "cors") c.put(req, res.clone()).catch(() => { });
  return res;
}

self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method === "POST" && url.pathname.endsWith("/share")) { e.respondWith(share(e)); return; }
  if (req.method !== "GET" || req.headers.has("range")) return;
  if (url.origin === self.location.origin) {
    if (/\.onnx$/.test(url.pathname) || !url.pathname.startsWith(new URL(self.registration.scope).pathname)) return; // modelos y otras apps: pasan directo
    e.respondWith(networkFirst(req)); return;
  }
  if (url.hostname === "cdn.jsdelivr.net" && /@\d+\.\d+\.\d+\//.test(url.pathname)) e.respondWith(cacheFirst(req));
});

async function share(e) {
  const back = n => Response.redirect(new URL("./?shared=" + n, self.registration.scope).href, 303);
  try {
    const fd = await e.request.formData();
    const c = await caches.open(SHARE_CACHE);
    for (const k of await c.keys()) await c.delete(k);
    let i = 0;
    for (const f of fd.getAll("media")) {
      if (!(f instanceof File)) continue;
      await c.put(new Request(new URL("shared/" + i + "-" + Date.now(), self.registration.scope).href), new Response(f, { headers: {
        "content-type": f.type || "application/octet-stream", "x-name": encodeURIComponent(f.name), "x-modified": String(f.lastModified || Date.now()) } }));
      i++;
    }
    return back(i);
  } catch (err) { return back(0); }
}
