# Turing — exploraciones visuales

Apps web para procesar fotos y videos en el teléfono con una estética propia (visión de máquina, cronofotografía, analógico intervenido, riso) y subirlos a Instagram. Todo corre en el navegador: no hay servidor ni se sube nada. Se publican con GitHub Pages y se usan desde Chrome para Android.

| App | Carpeta | Link | Qué hace |
|---|---|---|---|
| **Turing Studio** (la principal) | [`studio/`](studio/) | [abrir](https://juangithub123.github.io/Android-turing-feedback-/studio/) | Capas reordenables con guías (profundidad, segmentación, glitch…), máscaras y animación, para fotos, videos y la cámara en vivo; formatos de Instagram, clones, manchas, seguimiento de punto, estabilización, hyperlapse. Se instala (PWA) y recibe archivos desde **Compartir**. La versión anterior queda en [`studio/v1.html`](studio/v1.html). |
| Turing YOLO | [`yolo/`](yolo/) | [abrir](https://juangithub123.github.io/Android-turing-feedback-/yolo/) | Detección de objetos en tiempo real con recuadros, uniones y estilos HUD. |
| Turing Vision | [`vision/`](vision/) | [abrir](https://juangithub123.github.io/Android-turing-feedback-/vision/) | Segmentación y mapa de profundidad en tiempo real. |
| Turing Feedback | [`index.html`](index.html) | [abrir](https://juangithub123.github.io/Android-turing-feedback-/) | La app original: feedback generativo (reacción-difusión, caleidoscopio). |

Cada carpeta tiene su propio README de uso (qué hace cada control). Este archivo es la guía para seguir desarrollando.

---

## Dónde quedamos

- **Studio** es donde está el foco. YOLO y Vision quedaron como laboratorios: sus ideas se van pasando a Studio como capas.
- Los caminos estéticos elegidos: **1 · visión de máquina / archivo**, **3 · cronofotografía**, **4 · analógico intervenido**, con el **desfase de tintas** del riso.
- El usuario saca fotos y videos con la cámara normal y los procesa después; también hay cámara en vivo con las capas aplicadas. La exportación de video es cuadro por cuadro y puede tardar lo que necesite.
- **Studio v2** (diciembre 2026): pila de capas como Photoshop, con capas guía, máscaras, modos de mezcla y animación de parámetros; exportación con Mediabunny (WebCodecs); vista previa adaptativa; cámara en vivo; medición del teléfono integrada; service worker que activa la IA multinúcleo y deja usar la app sin conexión.
- Un teléfono potente reportó que **la profundidad cargaba pero nunca se procesaba**. Causa encontrada: crear dos sesiones de ONNX Runtime a la vez falla ("multiple calls to initWasm") y el modelo quedaba sin cargar en silencio. Arreglado en Vision y en Studio (creación en serie, calentamiento con límite de tiempo, paso a CPU si WebGPU falla, error visible).
- **Pendiente con el teléfono en la mano:** correr **Ajustes → Medir este teléfono** en varios teléfonos y pegar los resultados (sirven para ajustar los valores por defecto), probar la profundidad en GPU, exportar video y subir a Instagram.

---

## Correr y publicar

**En la computadora:** cualquier servidor estático en la raíz del repo, por ejemplo:

```bash
python3 -m http.server 8000
# http://localhost:8000/studio/   http://localhost:8000/yolo/   http://localhost:8000/vision/
```

Abrir el `index.html` con doble clic no funciona: el navegador bloquea la carga de los modelos y el service worker. La cámara (YOLO, Vision) necesita `https` o `localhost`.

**En el teléfono:** GitHub Pages publica `main` (Settings → Pages → Deploy from a branch → `main` / `(root)`). Un cambio unido a `main` aparece en uno o dos minutos; Pages deja que el navegador guarde la página hasta ~10 minutos. La app instalada se actualiza sola, no hace falta reinstalarla: el service worker de Studio pide primero la versión nueva y usa la guardada solo sin conexión.

No hay paso de build: se edita el HTML y se recarga.

---

## Estructura

```
index.html              Turing Feedback (original, no se tocó)
export-video.js         exportador de video cuadro por cuadro, compartido por las tres apps
yolo/index.html         Turing YOLO (una sola página: HTML + CSS + JS)
yolo/yolo11n.onnx       detección, 11 MB
vision/index.html       Turing Vision
vision/yolo11n-seg.onnx segmentación, 12 MB (también lo usa Studio para los clones)
vision/depth-anything-v2-small-q8.onnx   profundidad, 27 MB
studio/index.html       Turing Studio v2: HTML y CSS; el código está en studio/js/
studio/js/app.js        estado, interfaz, vista previa, cámara, exportación
studio/js/catalog.js    tipos de capa con sus controles, modos de mezcla, looks, migración de looks v1
studio/js/shaders.js    GLSL de cada efecto (WebGL2)
studio/js/engine.js     motor WebGL2: texturas, pasadas, pirámide de desenfoque, lectura de píxeles
studio/js/render.js     aplica la pila de capas a un cuadro (guías, máscaras, mezcla, caché, IA asíncrona)
studio/js/cpu.js        pixel sorting, manchas y capa de archivo (en CPU)
studio/js/ml.js         ONNX Runtime: profundidad (2 modelos) y segmentación
studio/js/media.js      Mediabunny: lectura de cuadros, escritura de MP4 con audio; alternativa con MediaRecorder
studio/js/motion.js     formatos, encuadre, análisis de movimiento (punto, estabilizar), marcador
studio/js/bench.js      medición del teléfono y recomendaciones
studio/js/util.js       utilidades
studio/models/midas-small-q8.onnx   profundidad rápida, 17 MB
studio/sw.js            service worker: share target, encabezados de aislamiento (COOP/COEP), caché para usar sin conexión
studio/v1.html          Turing Studio v1 (una sola página, como estaba)
studio/manifest.webmanifest, icon-192.png, icon-512.png   app instalable + share target
tools/smoke-test.mjs    prueba automática en Chromium
tools/quantize_weights.py  compresión int8 de pesos ONNX (así se hizo el modelo de profundidad)
```

---

## Convenciones

- **Sin framework ni build.** YOLO, Vision y Studio v1 son una página cada una (JS dentro de una IIFE con `"use strict"`). Studio v2 usa **módulos ES** en `studio/js/` cargados directo por el navegador. Lo compartido entre apps viejas va en archivos sueltos en la raíz (como `export-video.js`).
- **Interfaz en español rioplatense** ("tocá", "elegí", "probá"). Los comentarios del código también en español.
- **Pensada para el pulgar:** lienzo arriba, hoja de controles abajo con pestañas, chips, deslizadores e interruptores. Todo usable a 412 px de ancho.
- **Estética Turing:** fondo `#07080a`, texto `#ece8dd`, acento ámbar `#ffb547`, tipografías *Bricolage Grotesque* (títulos) y *Martian Mono* (todo lo demás). Las variables están en `:root` de cada página.
- **Dependencias externas por CDN con versión fija**, desde jsDelivr: YOLO, Vision y Studio v1 usan `onnxruntime-web@1.20.1` (`ort.webgpu.min.js`) y `mp4-muxer@5.1.3`; Studio v2 usa `onnxruntime-web@1.29.0` (`ort.webgpu.min.mjs`, como módulo) y `mediabunny@1.66.1`. Tipografías desde Google Fonts. Si se cambia una versión, hay que volver a probar todo.
- **Preferencias en `localStorage`** con la versión en la clave (`turing-studio-state-v2`, `turing-studio-looks-v2`, `turing-studio-device-v1`, y las de v1: `turing-studio-looks-v1`, `turing-studio-state-v1`; `turing-yolo-v2`, `turing-vision-v1`). Si cambia el formato, o se sube la versión de la clave o se migra al leer (Studio v2 importa los looks de v1 con `migrateV1Look`).
- **Modelos en la Cache API** (`turing-yolo-model`, `turing-vision-models`; Studio reusa la de Vision), así se descargan una vez.
- **Tamaños relativos a la salida:** en los dibujos, la unidad es `u = min(W,H)/1080`, así una línea de `2.6*u` mide 2,6 px en una salida de 1080 sin importar la resolución de la vista previa.

---

## Turing Studio por dentro

### Estado (`app.js`)

| Variable | Qué es |
|---|---|
| `stack` | La pila de capas, compartida por todos los archivos. Cada capa: `{id, type, on, name, op, blend, out:"img"|"guide", mask:{src, lo, hi, soft, inv}, anim:{clave:{s,f,a,p}}, p:{…}}`. Se guarda en `turing-studio-state-v2` y el historial (deshacer) guarda copias en JSON. |
| `items[]`, `cur` | Archivos cargados y el seleccionado: `{file, kind:"img"|"vid", w, h, bitmap?, info?, crop:{x,y,zoom}, trim:[a,b], dur, meta, motion, analysis}`. Encuadre, recorte y movimiento son **de cada archivo**. En la cámara, `cam.item` hace de archivo. |
| `G` | Ajustes globales: formato, tamaño de salida, fps, calidad de la vista previa, motor de la IA, duración de foto animada. |
| `DEFS` (`catalog.js`) | Un tipo de capa: `name`, `cat`, `kind` (`gpu`, `multi`, `cpu`, `overlay`, `ml`), `desc` y `params`. Cada control: `R` deslizador, `C` chips, `S` interruptor, `X` texto, `G` elegir guía, `H` subtítulo; `when: "k=v|w"`, `"k!v"`, `"k>n"` (con `&`) lo muestra solo en ese caso. |
| `LOOKS` | Looks incluidos: funciones que devuelven una pila. |

### Un cuadro, paso a paso (`Renderer.render` en `render.js`)

1. **Encuadre:** pasada `view` del original (textura con mipmaps) al tamaño de salida, con centro, escala y giro de `viewAt`. En hyperlapse con mezcla se promedian los subcuadros.
2. **Capas en orden.** Para cada capa encendida: evalúa la animación de sus parámetros (`evalParams`), corre su efecto (`_layer`) y lo envuelve en la mezcla común (`WRAP` en `shaders.js`: modo de mezcla, opacidad y máscara por guía o por luz). Si la capa es **guía**, el resultado se guarda en un mapa y la imagen sigue igual; las de abajo lo leen como máscara o como entrada (`p.g`).
   - Efectos de una pasada: GLSL en `FX`. Con pirámide de desenfoque (halación, glow, desenfoque, destello): `E.pyramid` (Kawase dual, media precisión si hay `EXT_color_buffer_float`). En CPU (pixel sorting, manchas, archivo): se lee la textura, se procesa y se vuelve a subir.
   - **IA** (`_depth`, `_seg`): en la vista previa es asíncrona (se dibuja el último mapa listo y `onAsync` pide otro cuadro cuando termina); al exportar es sincrónica. `mlEvery` y `Calcular cada` saltean cuadros.
3. **Caché de foto quieta:** si nada se anima, cada capa guarda su textura con una clave encadenada (la de la capa anterior + sus parámetros); al tocar un control solo se recalcula desde esa capa para abajo.
4. **Encima:** marcador del punto seguido (`post`). `viewGuide` muestra una guía en lugar del resultado.

Convención de texturas: fila 0 = arriba en todas; solo la pasada `present` invierte. El motor ata **todas** las texturas que lee un programa en cada pasada (las que faltan, a una textura vacía): si queda atada una textura vieja que es el destino, WebGL rechaza el dibujo ("feedback loop").

### Vista previa

`loop` dibuja solo si algo cambió (o si hay video, cámara o animación). En calidad **auto**, `adaptQuality` baja la resolución si un cuadro tarda más de 45 ms y la sube si tarda menos de 16. El tiempo de cada capa se ve en la lista de capas.

### Exportar (`renderVideo`, `renderPhoto`)

- **Foto:** pila completa al tamaño de salida, JPEG 95%. Con capas animadas se puede exportar como video de `G.pdur` segundos.
- **Video:** `readFrames` (Mediabunny `CanvasSink.canvasesAtTimestamps`, decodifica con WebCodecs a un tamaño reducido: `1,15 ×` lo que pide la salida) → `Renderer.render` → `VideoWriter` (Mediabunny `CanvasSource` → MP4 en memoria, H.264 si el equipo lo codifica, si no HEVC, VP9 o AV1). El audio se copia sin recodificar (`EncodedPacketSink` → `EncodedAudioPacketSource`) intercalado con el video, solo a velocidad 1 y si el códec entra en MP4.
- **Sin WebCodecs** (Firefox): `readFrames` busca cada instante en un `<video>` y `VideoWriter` graba con MediaRecorder reanudando un instante por cuadro. Antes de reanudar espera a la GPU (`E.finish()`) y compensa el desfase acumulado; si no, el video sale más largo de lo que debe.
- **Vista previa renderizada:** lo mismo a 360 px y 12 fps (borrador, IA cada 2 cuadros) o 540 px y 24 fps (media).

### Cámara en vivo

`getUserMedia` → la misma vista previa con `live: true` (las capas de tiempo y movimiento usan el reloj). La foto se procesa a resolución completa con `renderPhoto` y el original se agrega a la tira. La grabación copia `E.canvas` a un lienzo de 720 px por cuadro y lo graba con MediaRecorder (+ micrófono).

### IA (`ml.js`)

- Las sesiones se crean **de a una** (ONNX Runtime falla si se crean dos a la vez) y cada modelo corre sus inferencias en fila.
- `Model.load`: baja el modelo (Cache API, `turing-vision-models`), crea la sesión en WebGPU si hay adaptador, hace una inferencia de calentamiento con límite (60 s en GPU) y, si falla, pasa a WASM y guarda esa preferencia en `turing-studio-device-v1`.
- WASM usa `min(4, núcleos − 1)` hilos cuando la página está **aislada** (`crossOriginIsolated`), cosa que en GitHub Pages solo se consigue con los encabezados que agrega `sw.js` (COOP `same-origin` + COEP `credentialless`). La primera visita recarga una vez para quedar aislada.

### Para agregar cosas

- **Un efecto:** entrada en `DEFS` (controles) y en `FX` de `shaders.js` (función `vec4 fx(vec2 uv, vec2 fc)` con uniforms `u_<clave>`; los chips de color llegan como `vec3`, los demás como índice). Si necesita varias pasadas, un `case` en `_layer`.
- **Un look:** una función más en `LOOKS`.
- **Compatibilidad:** `normalizeLayer` completa parámetros nuevos al leer pilas guardadas; si cambia el significado de un valor, migrarlo ahí.

### Otros detalles

- **Compartir desde la galería:** el manifiesto declara un `share_target` (POST a `./share`); `sw.js` guarda los archivos en la caché `turing-studio-shared` y redirige a `./?shared=N`; `takeShared` los carga.
- **Sin conexión:** `sw.js` guarda la app (red primero) y las librerías con versión fija del CDN (caché primero). Los `.onnx` no pasan por el service worker: los guarda la app.
- **Depuración:** con `?debug` queda `window.__studio` (`stack`, `items`, `select`, `runExport`, `applyLook`…) para la consola o Playwright.

---

## `export-video.js`

Lo usan YOLO, Vision y Studio v1 (Studio v2 exporta con Mediabunny, ver arriba). `FrameExport.run(o)` devuelve `{blob, codec, audio, frames}` o `null` si se canceló.

| Opción | |
|---|---|
| `video`, `canvas` | el `<video>` de origen y el lienzo que se codifica (ancho y alto **pares**, fijados antes de llamar) |
| `fps` | cuadros por segundo de salida |
| `process(t, i, srcT)` | async; dibuja el cuadro `i` en `canvas`. `t` es el tiempo de salida y `srcT` el del original |
| `start`, `end` | tramo del original, en segundos |
| `speed` | hyperlapse: segundos de original por segundo de salida (con `speed ≠ 1` no hay audio) |
| `file`, `noAudio` | archivo original para copiar el audio; `noAudio` lo omite |
| `onProgress(i, n, etaMs)`, `onStatus(texto)`, `cancelled()` | progreso y cancelación |

Por cada cuadro busca el tiempo en el video, espera `seeked`, llama a `process` y codifica el lienzo con WebCodecs con su tiempo exacto. Prefiere H.264 + AAC y, si el equipo no los codifica, usa VP9/AV1 + Opus dentro del mismo MP4. Si el WebM no trae duración la averigua buscando el final.

---

## Modelos

| Archivo | Origen | Cómo se generó | Licencia |
|---|---|---|---|
| `yolo/yolo11n.onnx` | `yolo11n.pt` de [ultralytics/assets](https://github.com/ultralytics/assets/releases) | `YOLO("yolo11n.pt").export(format="onnx", dynamic=True, simplify=True, opset=17)` | AGPL-3.0 |
| `vision/yolo11n-seg.onnx` | `yolo11n-seg.pt`, ídem | ídem | AGPL-3.0 |
| `vision/depth-anything-v2-small-q8.onnx` | `depth_anything_v2_vits_dynamic.onnx` de [fabio-sim/Depth-Anything-ONNX v2.0.0](https://github.com/fabio-sim/Depth-Anything-ONNX/releases) | `python tools/quantize_weights.py <original> <salida>` (reproduce el archivo del repo byte por byte) | Apache-2.0 |
| `studio/models/midas-small-q8.onnx` | `model-small.onnx` de [isl-org/MiDaS v2.1](https://github.com/isl-org/MiDaS/releases/tag/v2_1) | pasado a opset 13 con `onnx.version_converter.convert_version`, después `tools/quantize_weights.py` (correlación con el original 0,996) | MIT |

- Para exportar YOLO: `pip install ultralytics` (instala PyTorch). Las salidas: detección `[1, 84, N]`; segmentación `[1, 116, N]` + prototipos `[1, 32, 160, 160]`. Entrada con letterbox gris 114, valores 0–1.
- Depth Anything: entrada con normalización ImageNet y lados múltiplos de 14; salida de profundidad relativa inversa (más alto = más cerca). MiDaS small: entrada fija 256×256 (nombre `"0"`), misma normalización, salida `[1, 256, 256]` también inversa. En ONNX Runtime Web se carga con `extra: {session: {disable_quant_qdq: "1"}}` para que los pesos int8 se expandan una vez al cargar.
- Motor en YOLO y Vision: WebGPU si el navegador tiene adaptador; si no, WebAssembly con `ort.env.wasm.proxy = true` (la inferencia corre en un worker). Con el proxy el buffer de entrada se transfiere y queda vacío: hay que crear uno nuevo por inferencia. En Studio v2, ver [IA](#ia-mljs).

---

## Pruebas

### Prueba automática

```bash
# una vez: las librerías del CDN en tools/.cache (está en .gitignore)
mkdir -p tools/.cache && cd tools/.cache
npm pack onnxruntime-web@1.20.1 onnxruntime-web@1.29.0 mediabunny@1.66.1 mp4-muxer@5.1.3
for f in *.tgz; do d=${f%.tgz}; mkdir -p $d && tar xzf $f -C $d --strip-components=1; done; rm *.tgz; cd ../..

node tools/smoke-test.mjs --local     # o sin --local si hay acceso a cdn.jsdelivr.net
```

Necesita Playwright con Chromium (en los entornos de Claude Code en la nube ya está instalado). Carga las apps; en Studio recorre los looks, arma *Profundidad → Pixel sorting guiado*, agrega un Glitch como guía, duplica, reordena, deshace, exporta una foto, hace la vista previa borrador y exporta un video con Vigilancia + estabilizar + hyperlapse 2×, usa la cámara simulada (foto y video) y revisa Ajustes. Falla si aparece un error de JavaScript. Tarda ~1 minuto. Las capturas quedan en `tools/.cache/shots/`. El service worker se bloquea en la prueba (las librerías locales no llegarían a sus pedidos).

### Lo que no se puede probar en Chromium headless

- **GPU real:** la GPU es SwiftShader (por software). WebGPU anda con `--enable-unsafe-webgpu --use-webgpu-adapter=swiftshader`, pero es mucho más lenta que en un teléfono: sirve para ver que funciona, no para medir.
- **AAC:** este Chromium no codifica AAC (sí H.264, VP9 y Opus). La copia de audio sí se probó (AAC y Opus del original entran al MP4 sin recodificar).
- **Firefox:** no se puede instalar en este entorno. El camino sin WebCodecs ni WebGPU se probó en Chromium borrando `VideoEncoder` y sin adaptador.
- **Share target y Web Share:** se puede simular el POST a `./share` con `fetch`, pero no el menú Compartir real.

### Mediciones (Chromium en la nube, 4 núcleos, GPU por software)

No representan un teléfono, pero muestran las diferencias entre caminos. En un teléfono, **Ajustes → Medir este teléfono** da los números reales.

| Qué | Antes | Ahora |
|---|---|---|
| Profundidad en CPU (Depth Anything, 1 hilo → 4 hilos con aislamiento) | 875 ms | 320 ms |
| Segmentación en CPU (1 → 4 hilos) | 234 ms | 65–120 ms |
| Profundidad rápida (MiDaS small) en CPU, 1 hilo | — | 345 ms (Depth Anything a igual tamaño: 640) |
| Exportar 4 s de video 576×720 con el look Tibio | 22,5 s (buscar cada cuadro + MediaRecorder) | 11,4 s (Mediabunny + WebCodecs) |
| Vista previa borrador de esos 4 s | 9,3 s | 2,5 s |
| Codificar H.264 1080×1350 (WebCodecs) | — | ~100 cuadros/s |
| Pixel sorting 540×675 (vertical / en ángulo) | — | 14 / 32 ms |

### Cómo se validaron los efectos de movimiento

Con videos sintéticos de los que se conoce el movimiento real: una escena más grande que el cuadro, recorrida con paneo + temblor + giro conocidos (OpenCV, `warpAffine`), con una persona recortada cruzando. Así se compara el movimiento estimado contra el real y se mide el temblor que queda en el video exportado (correlación de fase entre cuadros, componente de alta frecuencia). Resultados en la última versión: error del movimiento estimado 0,9 / 0,2 px sobre un temblor de 5 px; temblor exportado de 6,2 / 4,9 px a 2,4 / 0,3 px. Fotos de prueba útiles: `bus.jpg` y `zidane.jpg` que vienen con `ultralytics`.

---

## Limitaciones conocidas

- Chrome no abre fotos **HEIC**: la cámara tiene que guardar en JPEG.
- **Sin GPU** todo es lento: profundidad 0,3–0,9 s por cuadro en CPU; Studio con clones ~0,7 s por cuadro; el análisis de movimiento ~3 s por segundo de video. Si se va de la app, Chrome frena el proceso (se pide `wakeLock` para que no se apague la pantalla).
- **Firefox:** sin WebGPU ni WebCodecs en Android: IA en CPU, exportación grabando (más lenta y sin audio).
- El pixel sorting y las manchas corren en la CPU: en video a resolución completa son las capas más pesadas después de la IA (usar **Detalle: medio o rápido**).
- Clones: funcionan mejor con el teléfono quieto y alguien que se mueva bastante; si las copias quedan tapadas por el sujeto, más desfase.
- Centrar en un punto solo puede mover el encuadre dentro del **margen**.
- En hyperlapse el video sale sin audio.
- Las exportaciones se arman en memoria (`BufferTarget`): videos muy largos pueden quedarse sin memoria en el teléfono.
- YOLO11 es AGPL-3.0: tenerlo en cuenta si el proyecto se vuelve comercial o se distribuye de otra forma.

---

## ¿Conviene un APK?

Se puede compilar, pero hoy **no funcionaría mejor**:

- **TWA** (Trusted Web Activity, con Bubblewrap): un APK que abre la misma página en Chrome a pantalla completa. Es exactamente el mismo motor que la app instalada desde Chrome; sirve para publicarla en Play Store. Para que no muestre la barra de dirección, `assetlinks.json` tiene que estar en la raíz del dominio (`juangithub123.github.io/.well-known/`), o sea en otro repo.
- **Capacitor** (WebView con la app adentro): funciona sin conexión y puede traer los modelos incluidos, pero el WebView no tiene el service worker ni los encabezados de aislamiento sin trabajo extra, así que la IA en CPU usaría un solo núcleo (más lenta que en Chrome), y WebGPU en WebView depende de la versión del teléfono.
- **Nativa** (Kotlin con MediaCodec, OpenGL ES y LiteRT con delegado de GPU o NPU): ahí sí sería más rápida, sobre todo la IA y la exportación, pero es reescribir la app.

La PWA instalada desde Chrome ya tiene ícono, pantalla completa, menú Compartir y uso sin conexión. Si más adelante hace falta Play Store, el camino es TWA (se puede armar con un workflow de GitHub Actions, que ya trae el SDK de Android).

---

## Ideas pendientes

Conversadas y no hechas todavía, más o menos en orden de interés:

- **Probar todo en el teléfono** y ajustar valores por defecto con material real (viajes, gente, carteles), usando las mediciones de varios teléfonos.
- **Más efectos de tiempo:** slit-scan, desplazamiento temporal guiado por profundidad (lo cercano en el presente, lo lejano en el pasado).
- **Pixel sorting en GPU** (ordenamiento bitónico por tramos) para que sea liviano en video y en la cámara.
- **Manchas** a partir de detecciones de YOLO; zona de interés para la detección.
- **Más looks de imagen:** ASCII, LUTs `.cube`.
- **Mejorar la imagen del teléfono:** reducción de ruido y mejora de resolución con un modelo chico.
- Audio en hyperlapse (acelerado o un fragmento elegido).
- Exportar videos largos directo a un archivo (`StreamTarget` + File System Access) en vez de en memoria.
