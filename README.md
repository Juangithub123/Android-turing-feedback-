# Turing — exploraciones visuales

Apps web para procesar fotos y videos en el teléfono con una estética propia (visión de máquina, cronofotografía, analógico intervenido, riso) y subirlos a Instagram. Todo corre en el navegador: no hay servidor ni se sube nada. Se publican con GitHub Pages y se usan desde Chrome para Android.

| App | Carpeta | Link | Qué hace |
|---|---|---|---|
| **Turing Studio** (la principal) | [`studio/`](studio/) | [abrir](https://juangithub123.github.io/Android-turing-feedback-/studio/) | Looks para fotos y videos ya sacados, formatos de Instagram, clones con desfase de tiempo, manchas, seguimiento de punto, estabilización, hyperlapse. Se instala (PWA) y recibe archivos desde **Compartir**. |
| Turing YOLO | [`yolo/`](yolo/) | [abrir](https://juangithub123.github.io/Android-turing-feedback-/yolo/) | Detección de objetos en tiempo real con recuadros, uniones y estilos HUD. |
| Turing Vision | [`vision/`](vision/) | [abrir](https://juangithub123.github.io/Android-turing-feedback-/vision/) | Segmentación y mapa de profundidad en tiempo real. |
| Turing Feedback | [`index.html`](index.html) | [abrir](https://juangithub123.github.io/Android-turing-feedback-/) | La app original: feedback generativo (reacción-difusión, caleidoscopio). |

Cada carpeta tiene su propio README de uso (qué hace cada control). Este archivo es la guía para seguir desarrollando.

---

## Dónde quedamos

- **Studio** es donde está el foco. YOLO y Vision quedaron como laboratorios: sus ideas se van pasando a Studio como capas.
- Los caminos estéticos elegidos: **1 · visión de máquina / archivo**, **3 · cronofotografía**, **4 · analógico intervenido**, con el **desfase de tintas** del riso.
- El usuario saca fotos y videos con la cámara normal y los procesa después. El tiempo real solo importa como vista previa. La exportación de video es cuadro por cuadro y puede tardar lo que necesite.
- Todo lo de este README está unido en `main`. **GitHub Pages hoy publica la rama `claude/yolo-overlay-web-app-uztf7r`**, no `main`: después de unir, hay que llevar esa rama al mismo commit (o cambiar la rama en Settings → Pages).
- Studio ya se usa en un Android real y funciona bien. Los editores de punto y de objetos (los más nuevos) todavía se probaron solo en Chromium sin GPU (ver [Pruebas](#pruebas)).

---

## Correr y publicar

**En la computadora:** cualquier servidor estático en la raíz del repo, por ejemplo:

```bash
python3 -m http.server 8000
# http://localhost:8000/studio/   http://localhost:8000/yolo/   http://localhost:8000/vision/
```

Abrir el `index.html` con doble clic no funciona: el navegador bloquea la carga de los modelos y el service worker. La cámara (YOLO, Vision) necesita `https` o `localhost`.

**En el teléfono:** GitHub Pages publica `main` (Settings → Pages → Deploy from a branch → `main` / `(root)`). Un cambio unido a `main` aparece en uno o dos minutos; Pages deja que el navegador guarde la página hasta ~10 minutos. La app instalada no guarda una copia propia: se actualiza sola, no hace falta reinstalarla.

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
studio/index.html       Turing Studio
studio/fx.js            motor de efectos de tiempo, movimiento, profundidad y pixel sorting (WebGL2)
studio/sw.js            service worker: solo recibe los archivos compartidos desde la galería
studio/manifest.webmanifest, icon-192.png, icon-512.png   app instalable + share target
tools/smoke-test.mjs    prueba automática en Chromium
tools/quantize_weights.py  compresión int8 de pesos ONNX (así se hizo el modelo de profundidad)
```

---

## Convenciones

- **Una página por app, sin framework ni build.** HTML + CSS + JS en un solo archivo, JS moderno dentro de una IIFE con `"use strict"`. Lo compartido entre apps va en archivos sueltos en la raíz (como `export-video.js`).
- **Interfaz en español rioplatense** ("tocá", "elegí", "probá"). Los comentarios del código también en español.
- **Pensada para el pulgar:** lienzo arriba, hoja de controles abajo con pestañas, chips, deslizadores e interruptores. Todo usable a 412 px de ancho.
- **Estética Turing:** fondo `#07080a`, texto `#ece8dd`, acento ámbar `#ffb547`, tipografías *Bricolage Grotesque* (títulos) y *Martian Mono* (todo lo demás). Las variables están en `:root` de cada página.
- **Dependencias externas por CDN con versión fija:** `onnxruntime-web@1.20.1` (`ort.webgpu.min.js`) y `mp4-muxer@5.1.3`, desde jsDelivr; tipografías desde Google Fonts. Si se cambia una versión, hay que volver a probar todo.
- **Preferencias en `localStorage`** con la versión en la clave (`turing-studio-looks-v1`, `turing-studio-state-v1`, `turing-yolo-v2`, `turing-vision-v1`). Si cambia el formato, o se sube la versión de la clave o se migra al leer (como hace `mergeLook` en Studio).
- **Modelos en la Cache API** (`turing-yolo-model`, `turing-vision-models`; Studio reusa la de Vision), así se descargan una vez.
- **Tamaños relativos a la salida:** en los dibujos, la unidad es `u = min(W,H)/1080`, así una línea de `2.6*u` mide 2,6 px en una salida de 1080 sin importar la resolución de la vista previa.

---

## Turing Studio por dentro

Todo está en `studio/index.html`. El JS está dividido en secciones con comentarios `/* ---------- nombre ---------- */`; buscá por esos títulos.

### Estado

| Variable | Qué es |
|---|---|
| `items[]`, `cur` | Archivos cargados y el seleccionado. Cada uno: `{file, kind:"img"|"vid", w, h, bitmap?, url?, crop:{x,y,zoom}, trim:[a,b], dur, meta:{date,gps}, motion, analysis}`. El encuadre, el recorte de tiempo y el movimiento son **de cada archivo**. |
| `L` | El **look** actual, compartido por todos los archivos. Un objeto por capa: `grade`, `film`, `riso`, `clones`, `hud`, `blobs`. Sus valores por defecto están en `DEFAULT`. |
| `G` | Ajustes globales: `fmt` (formato), `size` (1080 o 2160), `fps` de exportación. |
| `PRESETS` | Los looks incluidos: `[nombre, mk({capa:{...}})]`; `mk` completa con `DEFAULT`. |
| `it.motion` | Ajustes de movimiento del archivo (`MDEF`): trackeo, centrado, marcador, estabilizar, velocidad, mezcla. |
| `it.track` | Recorrido del punto: muestras en la grilla de `trackGrid` sobre **todo** el video (`x`, `y`, confianza `s`, `key` = puesto a mano; `NaN` = sin punto). `trackA` lo devuelve con los huecos completados. |
| `it.objs` | Objetos para clones: `fr` (detecciones por muestra, cajas en el original) y `subs` (los elegidos a mano, con cortes `from`/`to`). `objsOf` descarta `fr` si cambia el encuadre, la confianza o el detalle. |
| `it.analysis` | Movimiento de cámara (para estabilizar) con una clave (`analysisKey`) que lo invalida si cambian el recorte, la velocidad o los fps. |
| `editMode`, `ed` | Editor abierto (`"track"`, `"objs"` o `null`) y su estado: muestra actual, deshacer, arrastre. |

### Un cuadro, paso a paso (`renderFrame`)

1. **Encuadre** (`viewAt` → `drawView`): centro, tamaño y giro en el original. Sale del formato y el zoom; si hay análisis, del punto seguido (centrar) o de la cámara suavizada (estabilizar). Se dibuja en el lienzo `comp` al tamaño de salida.
2. **Clones** (si la capa está activa en un video): recorte del sujeto con YOLO11n-seg (`cutout`) y copias atrasadas (`drawClones`). Solo en la exportación y la vista previa renderizada, porque necesita los cuadros anteriores.
3. **Manchas, detección** (`detectBlobs`) sobre `comp`.
4. **Efectos** (`fx.run`, en `studio/fx.js`), si hay alguno activo: ver abajo.
5. **WebGL2**, una sola pasada (`FS`): revelado → riso (tintas corridas o duotono con semitono) → película (halación, difusión, viñeta, grano). Resultado en `out`.
6. **Encima de `out`:** manchas (`drawBlobs`), marcador del punto (`drawMarker`) y capa de archivo (`drawHud`).

La vista previa (`loop`) llama a `renderFrame` a resolución de pantalla; la exportación, al tamaño de salida. Las animaciones (grano, código de tiempo) usan el **tiempo del video**, no el reloj, para que el resultado exportado sea parejo.

### Exportar

- **Foto:** `exportPhoto` → JPEG 95%.
- **Video:** `runExport` → si hace falta, `analyze` → `exportVideo` → `FrameExport.run` (ver abajo). Para cada cuadro: encuadre (+ mezcla de cuadros en hyperlapse), clones, `renderFrame`. La **vista previa renderizada** es lo mismo a 480 px, sin audio.
- **Resultado:** botón Compartir (Web Share con archivos, va directo a Instagram o a la galería) o Descargar.

### Tiempo y movimiento (capas de cada video, en la pestaña Capas)

Orden: velocidad → trackeo → interpolar y suavizar → clavar al centro → estabilizar → mezcla de cuadros → marcador. `m.speed` y `m.blend` son los valores **efectivos**: los calcula `mSync` a partir de los interruptores (`speedOn`/`speedV`, `blendOn`/`blendV`).

- **Grilla del trackeo** (`trackGrid`): cae siempre justo sobre los cuadros que se exportan (`trim[0] + i·speed/fps`) y los de la mezcla, para no interpolar al clavar. `trate` 0 = solo esos; si no, se subdivide hasta llegar a esa cantidad por segundo. Si cambia la velocidad o el recorte, `trackOf` remuestrea desde el último recorrido editado.
- **Clavar** (`viewAt` + `lockZoom`): el centro del encuadre es el punto, sin límite en los bordes. El zoom es uno solo para todo el tramo: el necesario para no salirse, con tope `lockMax`. Lo que falte lo completa `drawView` (espejo, desenfoque o negro). `realDets` descarta objetos detectados en los reflejos.
- **Estabilizar con el punto clavado:** solo aporta giro y escala; `analyze` usa el recorrido del punto para saber dónde comparar.
- **Punto** (`trackRun`): recorre la grilla de arriba. Con muestras separadas (más de 0,15 s) agranda el área de búsqueda, no usa inercia y prueba tres tamaños, porque entre cuadros lejanos el objeto salta y cambia de escala. Por muestra, `seekPoint` toma solo el área de búsqueda (`grabWin`, escalada según el tamaño del punto) y correlaciona a color, primero grueso y después fino con subpíxel. Usa dos plantillas: una que se adapta de a poco y un **ancla** (el punto puesto a mano) que corrige la deriva. Arranca en `edOrigin` (último keyframe, keyframe elegido o cursor, según `tfrom`) y para en el próximo keyframe. **No borra nada por adelantado:** cada muestra se reemplaza al encontrarla. Si la confianza baja de `tmin`, según `tlost` frena a los 0,6 s o sigue buscando; al reencontrarlo, el hueco queda en `NaN` y `trackA` lo interpola (curva Hermite o recta, `tgap`).
- **Cámara** (`analyze`): busca cada cuadro un poco después de su inicio (`+0.002 s`; en el instante exacto a veces devuelve el cuadro anterior), lo pasa a gris a 360 px de lado corto (`grayFrame`) y compara 42 parches en grilla entre cuadros consecutivos, descarta atípicos por mediana y ajusta una **similitud** (traslación, giro, escala) por mínimos cuadrados (`frameMotion`).
- Suavizado gaussiano con **reflexión impar** en los bordes (`gauss`) para que un paneo no quede atrasado al principio y al final.
- **Estabilizar sin punto:** el encuadre se corre por la diferencia entre el movimiento real y el suavizado (`camAt`), dentro del **margen**.
- **Hyperlapse:** `speed` en `FrameExport.run` (muestrea el original más rápido; sin audio).

### Efectos de tiempo, movimiento, profundidad y píxeles (`studio/fx.js`)

Orden: slit-scan y desplazamiento → movimiento → estelas → profundidad → pixel sorting → look. Los shaders están en `FS` y cada paso se dibuja con `pass(nombre, destino, valores)`.

- **Tiempo:** todo se mide en segundos **de salida** (`outT`). Si el tiempo retrocede o salta más de 0,6 s, el estado se borra. Cada estado guarda `prev` y `cur`, así cambiar un ajuste en pausa recalcula el mismo cuadro sin avanzar.
- **Historial** (`ring`): textura con capas, hasta 128 cuadros. Si no entra en `budget` (110 MB en vista previa, 220 MB al exportar) baja la resolución de los cuadros viejos.
- **Movimiento:** `diff` compara en chico (480 px) con un cuadro anterior, el fondo aprendido o el primer cuadro. Con `hole` compara contra ocho momentos y se queda con la menor diferencia, para no tomar como movimiento el fondo que queda al descubierto. `grow` da la máscara (r) y el interior seguro (g), que es lo único que pisa color ya acumulado. `acc` guarda color y máscara con su fade.
- **Máscaras** (`mk`, "Aplicar en"): todo, lo que se mueve, lo quieto, cerca o lejos. Las usan los efectos y también revelado, película y riso. `needs(look)` dice qué hay que calcular, aunque la capa de detección o de profundidad esté apagada.
- **Profundidad:** `runDepth` en `index.html`, con el modelo de Vision. Al exportar, cuadro por cuadro. En la vista previa, `depthReady` muestra cada cuadro **solo con su propio mapa** (nunca con el del anterior, que deja la silueta corrida) y guarda los mapas en `dCache` para la próxima vuelta.
- **Pixel sorting:** en la CPU (`sortPixels`), con la máscara en el canal alfa.
- Si cambia `fx.js`, subir el número en `<script src="fx.js?v=N">` para que el teléfono no use la versión guardada.

### Objetos para clones

`segRun` (detección) → `chooseDets` (qué se clona) → `cutout` (recorte). El editor y la exportación usan **el mismo** `chooseDets`, así lo que se ve marcado es lo que se procesa. Con "Elegidos a mano", `scanObjs` detecta todo el tramo una vez (cada 0,1–0,2 s) y `linkSub` enlaza a cada elegido hacia adelante y hacia atrás por superposición, cercanía e histograma de color de la máscara. Cortar o sumar solo recalcula el enlace, sin volver a correr el modelo. Si falta detectar algo, se hace antes de exportar.

### Manchas

`detectBlobs`: valor por píxel según la fuente (movimiento con memoria, luces, sombras, rango, color HSV, saturación, bordes Sobel) a la resolución "Detalle" → umbral → apertura y dilatación (`morph`) → componentes conexas → filtro por área → seguimiento por cercanía con predicción de velocidad, persistencia y suavizado. Si se vuelve a detectar **el mismo cuadro** (cambió un ajuste con el video pausado) se parte del estado guardado en `blobBase`, para no avanzar el seguimiento. `drawBlobs` dibuja rellenos (en un lienzo aparte recortado con la forma de caja o de mancha), máscara, estelas, uniones, formas, etiquetas y panel.

### Para agregar cosas

- **Un look:** una línea más en `PRESETS`.
- **Un ajuste a una capa:** valor en `DEFAULT`, control en el HTML de la tarjeta (`data-k` para deslizadores, `data-chips` + entrada en `CHIPS`, `data-sw` para interruptores, `data-text` para texto; `data-when="capa.clave=valor"` lo muestra solo en ese caso), formato del valor en `FMTS` si no es un porcentaje, y usarlo en el shader o en el dibujo. Los controles se conectan solos.
- **Una capa nueva:** objeto en `DEFAULT`, tarjeta `.layer` en el panel Capas con `data-on="capa"`, y su paso en `renderFrame` (antes del GL si modifica la imagen, después si dibuja encima).
- **Compatibilidad:** si cambia el significado de un valor guardado, migrarlo en `mergeLook`.

### Otros detalles

- **Compartir desde la galería:** el manifiesto declara un `share_target` (POST multipart a `./share`). `sw.js` guarda los archivos en la caché `turing-studio-shared` y redirige a `./?shared=N`; `takeShared` los carga. El service worker no guarda la app para usarla sin conexión.
- **Metadatos:** `parseExif` (fecha y GPS de JPEG) y `parseMp4` (`©xyz` para GPS y `mvhd` para la fecha, buscados en el primer y último MB del archivo).
- **Depuración:** con `?debug` en la dirección queda `window.__studio = {items, cur, viewAt}` para inspeccionar el estado desde la consola o desde Playwright.

---

## `export-video.js`

`FrameExport.run(o)` devuelve `{blob, codec, audio, frames}` o `null` si se canceló.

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

- Para exportar YOLO: `pip install ultralytics` (instala PyTorch). Las salidas: detección `[1, 84, N]`; segmentación `[1, 116, N]` + prototipos `[1, 32, 160, 160]`. Entrada con letterbox gris 114, valores 0–1.
- Depth Anything: entrada con normalización ImageNet y lados múltiplos de 14; salida de profundidad relativa inversa (más alto = más cerca). En ONNX Runtime Web se carga con `extra: {session: {disable_quant_qdq: "1"}}` para que los pesos int8 se expandan una vez al cargar.
- Motor: WebGPU si el navegador tiene adaptador; si no, WebAssembly con `ort.env.wasm.proxy = true` (la inferencia corre en un worker). Con el proxy el buffer de entrada se transfiere y queda vacío: hay que crear uno nuevo por inferencia.

---

## Pruebas

### Prueba automática

```bash
# una vez: ONNX Runtime y mp4-muxer en tools/.cache (está en .gitignore)
mkdir -p tools/.cache && cd tools/.cache
npm pack onnxruntime-web@1.20.1 mp4-muxer@5.1.3
for f in *.tgz; do d=${f%.tgz}; mkdir -p $d && tar xzf $f -C $d --strip-components=1; done; rm *.tgz; cd ../..

node tools/smoke-test.mjs --local     # o sin --local si hay acceso a cdn.jsdelivr.net
```

Necesita Playwright con Chromium (en los entornos de Claude Code en la nube ya está instalado). Carga las cuatro apps, recorre en Studio los looks, los modos de Manchas y los rellenos, exporta una foto y un video con estabilización + hyperlapse 2× + Vigilancia (generados en el mismo navegador), y falla si aparece un error de JavaScript. Tarda ~1 minuto. Las capturas quedan en `tools/.cache/shots/`.

### Lo que no se puede probar en Chromium headless

- **H.264 y AAC:** este Chromium solo codifica VP9/Opus, así que el camino H.264 del exportador no está probado.
- **WebGPU:** no hay adaptador; todo corre en WebAssembly (más lento que en un teléfono con GPU).
- **Share target y Web Share:** se puede simular el POST a `./share` con `fetch` (el service worker lo atiende), pero no el menú Compartir real.

### Cómo se validaron los efectos de movimiento

Con videos sintéticos de los que se conoce el movimiento real: una escena más grande que el cuadro, recorrida con paneo + temblor + giro conocidos (OpenCV, `warpAffine`), con una persona recortada cruzando. Así se compara el movimiento estimado contra el real y se mide el temblor que queda en el video exportado (correlación de fase entre cuadros, componente de alta frecuencia). Resultados en la última versión: error del movimiento estimado 0,9 / 0,2 px sobre un temblor de 5 px; temblor exportado de 6,2 / 4,9 px a 2,4 / 0,3 px. Fotos de prueba útiles: `bus.jpg` y `zidane.jpg` que vienen con `ultralytics`.

---

## Limitaciones conocidas

- Chrome no abre fotos **HEIC**: la cámara tiene que guardar en JPEG.
- **Sin GPU** todo es lento: Vision con profundidad ~1,3 s por cuadro; Studio con clones ~0,7 s por cuadro; el análisis de movimiento ~3 s por segundo de video. Si se va de la app, Chrome frena el proceso (se pide `wakeLock` para que no se apague la pantalla).
- Clones: funcionan mejor con el teléfono quieto y alguien que se mueva bastante; si las copias quedan tapadas por el sujeto, más desfase.
- Clavar un punto que pasa cerca del borde exige mucho zoom o completar los bordes.
- En hyperlapse el video sale sin audio.
- Las exportaciones se arman en memoria (`ArrayBufferTarget`): videos muy largos pueden quedarse sin memoria en el teléfono.
- YOLO11 es AGPL-3.0: tenerlo en cuenta si el proyecto se vuelve comercial o se distribuye de otra forma.

---

## Ideas pendientes

Conversadas y no hechas todavía, más o menos en orden de interés:

- **Probar todo en el teléfono** y ajustar valores por defecto con material real (viajes, gente, carteles).
- **Traer a Studio** la segmentación de Vision como capa y como máscara (retrato, recorte).
- **Manchas** a partir de detecciones de YOLO o de la máscara de segmentación; zona de interés para la detección.
- **Más looks de imagen:** tramado 1 bit, ASCII, LUTs `.cube`.
- **Mejorar la imagen del teléfono:** reducción de ruido y mejora de resolución con un modelo chico.
- **Looks:** reordenar capas, exportar e importar looks como archivo para compartirlos.
- Audio en hyperlapse (acelerado o un fragmento elegido).
