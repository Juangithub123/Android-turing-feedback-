# Turing — exploraciones visuales

Apps web para procesar fotos y videos en el teléfono con una estética propia (visión de máquina, cronofotografía, analógico intervenido, riso) y subirlos a Instagram. Todo corre en el navegador: no hay servidor ni se sube nada. Se publican con GitHub Pages y se usan desde Chrome para Android.

| App | Carpeta | Link | Qué hace |
|---|---|---|---|
| **Turing Studio** (la principal) | [`studio/`](studio/) | [abrir](https://juangithub123.github.io/Android-turing-feedback-/studio/) | Capas reordenables con guías, máscaras y animación; looks para fotos y videos, formatos de Instagram, clones con desfase de tiempo (con editor para elegir qué se clona), manchas, seguimiento de punto con editor, clavado al centro, estabilización, hyperlapse, slit-scan, estelas y efectos de profundidad; cámara en vivo. Se instala (PWA) y recibe archivos desde **Compartir**. La versión anterior sigue en [`studio/v1.html`](https://juangithub123.github.io/Android-turing-feedback-/studio/v1.html). |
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
- **Studio v2 es ahora la principal** (`studio/index.html` + `studio/js/`, diciembre 2026): pila de capas como Photoshop (guías, máscaras, mezcla, animación de parámetros), exportación con Mediabunny, vista previa adaptativa, cámara en vivo, medición del teléfono y service worker con IA multinúcleo y uso sin conexión. Se le pasaron los editores de punto y de objetos de la v1, el clavado al centro con zoom y relleno, y los efectos de tiempo y de profundidad (como capas). **La v1 quedó en `studio/v1.html`** por las dudas: guarda sus cosas con sus propias claves y no se tocó salvo el enlace a la versión nueva. La v1 ya se usó en un Android real; la v2 con los editores se probó en Chromium sin GPU (ver [Pruebas](#pruebas)).
- **Profundidad que "cargaba pero nunca se procesaba"** en un teléfono potente: crear dos sesiones de ONNX Runtime a la vez falla ("multiple calls to initWasm"), y si WebGPU no responde en la primera inferencia la profundidad queda esperando para siempre. Arreglado en Studio v1, v2 y Vision: sesiones en serie, inferencia de prueba con límite de tiempo y paso a la CPU (recordado en `turing-studio-ep-v1`).
- **Pendiente con el teléfono en la mano:** abrir Studio, correr **Ajustes → Medir este teléfono** en varios teléfonos y pegar los resultados (sirven para ajustar los valores por defecto).

---

## Correr y publicar

**En la computadora:** cualquier servidor estático en la raíz del repo, por ejemplo:

```bash
python3 -m http.server 8000
# http://localhost:8000/studio/   http://localhost:8000/yolo/   http://localhost:8000/vision/
```

Abrir el `index.html` con doble clic no funciona: el navegador bloquea la carga de los modelos y el service worker. La cámara (YOLO, Vision) necesita `https` o `localhost`.

**En el teléfono:** GitHub Pages publica la rama elegida en Settings → Pages → Deploy from a branch (hoy `claude/yolo-overlay-web-app-uztf7r`, ver arriba; lo ideal es `main` / `(root)`). Un cambio en esa rama aparece en uno o dos minutos; Pages deja que el navegador guarde la página hasta ~10 minutos. La app instalada se actualiza sola, no hace falta reinstalarla: el service worker de Studio pide primero la versión nueva y usa la guardada solo sin conexión.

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
studio/index.html       Turing Studio (v2, la que se usa): HTML y CSS; el código está en studio/js/
studio/v1.html          Turing Studio v1 (versión anterior, una sola página)
studio/fx.js            motor de efectos de tiempo, movimiento, profundidad y pixel sorting de la v1 (WebGL2)
studio/js/app.js        v2: estado, interfaz, vista previa, cámara, exportación
studio/js/catalog.js    v2: tipos de capa con sus controles, modos de mezcla, looks, migración de looks v1
studio/js/shaders.js    v2: GLSL de cada efecto (WebGL2)
studio/js/engine.js     v2: motor WebGL2 (texturas, pasadas, pirámide de desenfoque, lectura de píxeles)
studio/js/render.js     v2: aplica la pila de capas a un cuadro (guías, máscaras, mezcla, caché, IA asíncrona)
studio/js/cpu.js        v2: pixel sorting, manchas y capa de archivo (en CPU)
studio/js/ml.js         v2: ONNX Runtime, profundidad (2 modelos) y segmentación
studio/js/media.js      v2: Mediabunny (lectura de cuadros, MP4 con audio) y alternativa con MediaRecorder
studio/js/motion.js     v2: formatos, encuadre, trackeo de punto, clavado, estabilización, marcador
studio/js/editor.js     v2: editor de punto y de objetos (línea de tiempo, keyframes, cortar, deshacer)
studio/js/objects.js    v2: detectar, elegir y seguir objetos para los clones
studio/js/bench.js      v2: medición del teléfono y recomendaciones
studio/js/signals.js    v2: qué mueve cada control (mapas, valores, keyframes)
studio/js/groups.js     v2: grupos de capas y reordenación
studio/js/projects.js   v2: guardado automático y archivo .turing
studio/js/device.js     v2: topes de memoria según el equipo y por qué no hay WebGPU
studio/js/frames.js     v2: lectura de cuadros en orden para los trackeos
studio/js/util.js       v2: utilidades
studio/models/midas-small-q8.onnx   profundidad rápida para la v2, 17 MB
studio/sw.js            service worker: share target, caché para usar sin conexión, aislamiento (COOP/COEP) para todo menos v1.html
studio/manifest.webmanifest, icon-192.png, icon-512.png   app instalable + share target
tools/smoke-test.mjs    prueba automática en Chromium
tools/quantize_weights.py  compresión int8 de pesos ONNX (así se hizo el modelo de profundidad)
```

---

## Convenciones

- **Sin framework ni build.** YOLO, Vision y Studio v1 son una página cada una (JS dentro de una IIFE con `"use strict"`). Studio v2 usa **módulos ES** en `studio/js/` cargados directo por el navegador. Lo compartido entre apps va en archivos sueltos en la raíz (como `export-video.js`).
- **Interfaz en español rioplatense** ("tocá", "elegí", "probá"). Los comentarios del código también en español.
- **Pensada para el pulgar:** lienzo arriba, hoja de controles abajo con pestañas, chips, deslizadores e interruptores. Todo usable a 412 px de ancho.
- **Estética Turing:** fondo `#07080a`, texto `#ece8dd`, acento ámbar `#ffb547`, tipografías *Bricolage Grotesque* (títulos) y *Martian Mono* (todo lo demás). Las variables están en `:root` de cada página.
- **Dependencias externas por CDN con versión fija**, desde jsDelivr: YOLO, Vision y Studio v1 usan `onnxruntime-web@1.20.1` (`ort.webgpu.min.js`) y `mp4-muxer@5.1.3`; Studio v2 usa `onnxruntime-web@1.29.0` (`ort.webgpu.min.mjs`, como módulo) y `mediabunny@1.66.1`. Tipografías desde Google Fonts. Si se cambia una versión, hay que volver a probar todo.
- **Preferencias en `localStorage`** con la versión en la clave (`turing-studio-looks-v1`, `turing-studio-state-v1`, `turing-studio-ep-v1`; v2: `turing-studio-state-v2`, `turing-studio-looks-v2`, `turing-studio-device-v1`; `turing-yolo-v2`, `turing-vision-v1`). Si cambia el formato, o se sube la versión de la clave o se migra al leer (como hace `mergeLook` en Studio; la v2 importa los looks de la v1 con `migrateV1Look`).
- **Modelos en la Cache API** (`turing-yolo-model`, `turing-vision-models`; Studio reusa la de Vision), así se descargan una vez.
- **Tamaños relativos a la salida:** en los dibujos, la unidad es `u = min(W,H)/1080`, así una línea de `2.6*u` mide 2,6 px en una salida de 1080 sin importar la resolución de la vista previa.

---

## Turing Studio v1 por dentro (`v1.html`)

Es la versión anterior; la principal es la v2 (más abajo). Todo está en `studio/v1.html`. El JS está dividido en secciones con comentarios `/* ---------- nombre ---------- */`; buscá por esos títulos.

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

## Turing Studio v2 por dentro (`index.html` + `js/`)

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

### Base común de los efectos (3.0.0)

- **Tiempos en segundos:** los parámetros que antes contaban cuadros (Eco, guía Movimiento, memoria, persistencia, estela y velocidad de Manchas, desfase de Clones) valen por **1/30 de segundo** (`STEP` en `render.js`). A 30 fps el resultado es idéntico al de 2.9.0 y a 12, 24 o 60 dura lo mismo. `_tick` da el tiempo real transcurrido; el estado de cada efecto va en pares (`_pair`, `_swap`), así redibujar el mismo cuadro no lo altera.
- **Una corrida de IA por cuadro:** `_once(tipo, textura, fn)` comparte la inferencia entre las capas que miran la misma imagen (Personas y Clones, por ejemplo).
- **Memoria según el equipo (`device.js`):** `budgets()` usa `navigator.deviceMemory`. Las capas con historial (`HISTORY`) se reparten un tope común. `Engine.tick` borra las texturas sueltas que no se usan hace 90 cuadros o que pasan el tope; `_prune` libera lo de las capas borradas o apagadas. Con 4 GB o menos, las fotos se abren con 4096 px de lado largo como máximo.
- **Claves:** `sig` encadena firmas de 64 bits. Antes cada clave incluía entera a la anterior: se duplicaba por capa y con unas 23 fallaba.
- **Trackeos (`frames.js`):** `openFrames` lee en orden con Mediabunny (hacia atrás, de a tandas) y, si el decodificador falla o no responde, busca en el `<video>` como antes.
- **IA en CPU en un worker** (`ort.env.wasm.proxy`): la página no se congela mientras calcula. Si no anda, vuelve al hilo principal y lo recuerda (`turing-studio-mlworker-v1`); `?noproxy` lo desactiva para comparar.
- **WebGPU y placas PowerVR** (Moto G22 y otros con Helio G3x): Chrome lo habilita recién desde Android 16; ahí la IA va por la CPU y Ajustes lo explica.

### Señales, entradas y grupos (3.1.0)

- **Señales (`signals.js`):** `L.anim[clave]` acepta onda (como antes), `map` (una guía mueve el control píxel por píxel), `val` (un número por cuadro: manchas, cuánto ocupa una guía, punto trackeado, avance, control de grupo) y `keys` (keyframes, en el tiempo del video original). `evalParams` resuelve los números; los mapas se resuelven en el shader: `variantSource` arma una variante donde `u_clave` sale de la guía. `mapKeys` dice qué controles lo admiten: solo los que se leen en la pasada final. Al sumar un efecto, revisarla.
- **Entrada (`L.inp`):** `prev`, `orig`, `fb` (cuadro anterior) o el id de otra capa. El efecto lee esa imagen y se mezcla sobre lo de arriba (`uBase` en `WRAP`). El feedback y su opacidad se miden por 1/30 s. Las capas de IA nuevas leen el original; en la cámara en vivo, lo que les llega.
- **Grupos (`groups.js`):** la pila sigue siendo una lista; un grupo es una capa `group` seguida de sus miembros (`L.grp`). Toda reordenación pasa por `moveRow` + `fixGroups`.
- **Unión de capas:** `_fuse` junta Revelado, Viñeta y Grano seguidos (hasta 6) en una pasada (`fusedSource`), con sus mezclas y máscaras. En la vista previa espera 20 cuadros de pila quieta para no compilar mientras se edita. Diferencia con pasadas separadas: 1/255.
- **16 bits (`R.fmt`):** opcional en Ajustes. Lo que se sube desde un lienzo o arreglo va siempre a texturas `rgba8`.

### Proyectos (`projects.js`, 3.1.0)

- IndexedDB `turing-studio-db`: `projects` (registro), `files` (copia de cada foto o video, una vez) y `cuts` (máscaras, comprimidas). `touch()` programa el guardado; también guarda al salir de la app. Si un archivo no entra (tope 700 MB con poca RAM, 3 GB si no, o 60 % del espacio libre) se guarda todo lo demás y al abrir se pide el original (`askLost`).
- **`.turing`:** `TURING1\n` + largo + cabecera gzip (`pack`: Map, Date y arreglos numéricos) + archivos tal cual. Al importar se generan identificadores nuevos. Los nombres que vienen de un archivo se muestran siempre como texto (`esc`).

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
- `Model.load`: baja el modelo (Cache API, `turing-vision-models`), crea la sesión en WebGPU si hay adaptador, hace una inferencia de calentamiento con límite (30 s en GPU) y, si falla, pasa a WASM y guarda esa preferencia en `turing-studio-device-v1`.
- WASM usa `min(4, núcleos − 1)` hilos cuando la página está **aislada** (`crossOriginIsolated`), cosa que en GitHub Pages solo se consigue con los encabezados que agrega `sw.js` (COOP `same-origin` + COEP `credentialless`, a todo menos `v1.html`). La primera visita recarga una vez para quedar aislada.

### Editores de punto y de objetos (`editor.js`, `motion.js`, `objects.js`)

Son los de la v1 pasados a módulos. El editor ocupa la pantalla (`body.editing`): dibuja en su propio lienzo 2D (`#edView`, con `drawView`) sobre el mismo `<video>`, y mientras está abierto `loop` no renderiza la pila (llama a `editLoop`). La app le pasa lo que necesita en `ED.ctx` (`item`, `clones`, `persist`, `syncUI`, `wake`, `onClose`); `motion.js` lee el video, los fps y el formato de `env`, y `objects.js` lee los ajustes de la capa Clones con `oenv.params`.

- **Punto:** `it.track` guarda una grilla de muestras (`x`, `y`, `s` confianza, `key` puesto a mano) cada `step` segundos (`trate`: los cuadros que quedan o 5–30 por segundo). `trackRun` sigue hacia adelante o atrás por correlación de parches desde el keyframe que elige `tfrom`; `trackA` interpola los huecos (curva o recta) y suaviza (`tsmooth`). `viewAt` lo usa para clavar el punto al centro con un zoom fijo (`lockZoom`, tope `lockMax`); lo que falta en los bordes lo completa el shader `view` (`uFill`: espejo o desenfoque) o queda negro.
- **Objetos:** `it.objs.fr` guarda las detecciones por muestra e `it.objs.subs` lo elegido a mano (cada uno se enlaza cuadro a cuadro desde donde se tocó, con cortes `from`/`to`). Con la capa Clones en **Elegidos en el editor**, `_clones` le pide a la app qué recortar en cada cuadro (`pickDets` → `chooseDets`); al exportar, antes se detecta lo que falte (`scanObjs`).

### Efectos de tiempo y de profundidad

Capas `slitscan`, `tdisp` (tiempo por guía), `onlymove` (solo lo que se mueve), `trails` (estelas) y `depthfx` (sobre una guía Profundidad). Los shaders vienen de `fx.js` de la v1. Cada capa de tiempo lleva su reloj (`_tick`: si el tiempo salta para atrás o más de 0,6 s, empieza de cero), un historial circular `TEXTURE_2D_ARRAY` (`E.ring`, `_ring`, `_push`, con tope de memoria `RING_BUDGET`; si no entra, baja la resolución) y estados acumulados en pares de texturas que se alternan (`_pair`, `_step`). La máscara propia de cada efecto de la v1 se reemplaza por la máscara común de la capa.

### Para agregar cosas

- **Un efecto:** entrada en `DEFS` (controles) y en `FX` de `shaders.js` (función `vec4 fx(vec2 uv, vec2 fc)` con uniforms `u_<clave>`; los chips de color llegan como `vec3`, los demás como índice). Si necesita varias pasadas, un `case` en `_layer`.
- **Un look:** una función más en `LOOKS`.
- **Compatibilidad:** `normalizeLayer` completa parámetros nuevos al leer pilas guardadas; si cambia el significado de un valor, migrarlo ahí.

### Pixel sorting en la GPU (`gpusort.js`)
- Mismos parámetros que la versión de CPU (`cpu.js`). Cada línea de la imagen en la dirección del ordenamiento es una fila de una textura de datos de 32 bits (`rgba32f`/`rg32f`, hace falta `EXT_color_buffer_float`).
- `ps_prep` arma cada elemento (color empaquetado en un float, clave, comienzo de tramo); `ps_scan` propaga el comienzo del tramo (máximo acumulado, log2 N pasadas); `ps_key` arma la clave "comienzo del tramo · 1024 + clave", así un único ordenamiento bitonic de la fila entera (`ps_bit`, log2 N·(log2 N+1)/2 pasadas: 66 para 2048 px) deja cada tramo ordenado; `ps_out` vuelve a la imagen. Nada pasa por la CPU.
- Diferencia con la CPU: la variación del largo máximo es por tramo (no por pedazo). Comparado píxel por píxel con la CPU da 99,4–100 % de píxeles iguales con ángulos rectos y 98 % a 30°.
- Animación nueva "Ir ordenando" (`anim: "grow"`): pasadas de pares e impares (`ps_oe`), que mueven cada píxel como mucho un lugar; con pocas pasadas el ordenamiento queda a medias y se ve cómo avanza. También existe en la CPU.
- "Dónde ordenar": Auto usa lo que midió el equipo (la medición compara GPU y CPU a 540×675 y guarda `sortGpu` en el perfil); sin medición, la GPU salvo que sea por software (SwiftShader, llvmpipe), donde la CPU es más rápida.

### Shaders ISF (`isf.js`, ejemplos en `isfx.js`)
- Capa "Shader ISF": `p.code` guarda el `.fs`. La cabecera JSON da los parámetros del editor (`isfParams`: float → deslizador, long → opciones o deslizador entero, bool/event → interruptor, color → selector de color, point2D → dos deslizadores) con claves `i_<NOMBRE>`.
- Imágenes: `inputImage` es la imagen que llega a la capa; las dos primeras imágenes extra se eligen entre las guías (parámetros `g` y `g2`), así un shader puede usar la profundidad o la máscara de segmentación. Sin guía reciben la imagen de la capa.
- Traducción a GLSL ES 3.00: uniforms por entrada (`long` como float con `#define NOMBRE int(...)`), `gl_FragColor`/`texture2D` reemplazados, macros `IMG_PIXEL`, `IMG_NORM_PIXEL`, `IMG_THIS_PIXEL`, `IMG_SIZE`, `isf_FragNormCoord`, `TIME`, `TIMEDELTA`, `FRAMEINDEX`, `PASSINDEX`, `DATE`, `RENDERSIZE` (el de cada pasada). La cabecera queda como líneas vacías para que los errores digan la línea del archivo.
- Pasadas: `TARGET`, `PERSISTENT` (dos texturas que se alternan; solo avanzan si hay animación o video), `FLOAT`, `WIDTH`/`HEIGHT` con expresiones (`$WIDTH/2`, `max($HEIGHT*0.25, 8.0)`, `$parámetro`) evaluadas sin `eval`.
- Orientación: ISF tiene el origen abajo; las imágenes entran invertidas (`flipy`) y el resultado se vuelve a invertir, así el código corre tal cual. El resultado pasa por la mezcla, la opacidad y la máscara de la capa como cualquier efecto.
- Errores de compilación: `R.layerError(id)` y el editor los muestra; la capa deja pasar la imagen.
- No soportado: vertex shaders propios (`.vs`, `varying`), entradas de audio, `IMPORTED`, más de dos imágenes extra, más de 8 pasadas.
- Ejemplos (los verdes del editor usan una guía): Niebla de profundidad, Foco por profundidad, Parallax 3D, Curvas de nivel, Contorno de silueta, Estela del sujeto (feedback con buffer persistente), Glitch por máscara y Caleidoscopio. Looks nuevos: Niebla de color, Foto 3D y Silueta brillante.

### Zoom de la vista y pantallas táctiles (`zoom.js`, `touchui.js`)
- Zoom de la vista (no cambia el encuadre ni la exportación): `canvas.view` se amplía con una transformación CSS, de 1× (Fit: la imagen entera) a 10×. Pellizco con dos dedos (alrededor del punto medio, y también recorre), ruedita o pellizco del trackpad alrededor del cursor, botones ＋/－ (×1,5), el multiplicador (tocarlo pasa por 2×, 4×, 8×) y **Fit**. Con zoom, arrastrar con un dedo recorre la vista; sin zoom sigue moviendo el encuadre. Teclas: `+`, `−` y `0`. Vuelve a Fit al cambiar de archivo y no actúa dentro de los editores (tienen su zoom propio).
- Al pasar de 1,2×, 1,8× y 2,6× la vista previa se vuelve a dibujar con 1,5×, 2× y 3× más píxeles (`view.res` en `previewDims`), hasta el tamaño de la salida; así no se ve pixelada.
- Guarda de los deslizadores (CSS, solo con `body.coarse`, o sea `(pointer: coarse)`): el `input[type=range]` tiene `pointer-events: none` y solo la perilla, de 36 px, los recibe. Tocar o arrastrar en cualquier otro lado, pista incluida, hace scroll del panel y no cambia el parámetro. La clase `free` (la posición del video) conserva el toque en la pista.
- Barra de scroll lateral visible en los paneles (`touchui.js`): perilla naranja arrastrable de 36 px como mínimo y toque en la pista para ir a esa altura; aparece solo cuando el panel tiene scroll.
- **Pantalla completa** (`⛶` junto al zoom, o la tecla `F`): `body.fs` esconde la barra de arriba, la tira y los paneles, y el escenario pasa a `position: fixed; inset: 0`. Pide además la pantalla completa real del navegador (`requestFullscreen`, con prefijo `webkit` en Safari) y empuja una entrada al historial: el botón Atrás o `Esc` salen. Un toque en la imagen esconde o muestra todos los controles (`body.nui`, con transición); arrastrar y pellizcar siguen funcionando con los controles escondidos. En video hay una barra de posición propia (`#fsSeek`) y el botón de reproducir queda a mano. El botón `⟳` (solo donde existe `screen.orientation.lock`) fija horizontal o vertical; si no, alcanza con girar el teléfono, porque el manifiesto ya no fuerza vertical (`orientation: any`) y un `ResizeObserver` vuelve a dibujar al cambiar el tamaño. Para ver un video horizontal entero conviene el formato **Original** o **16:9** en Encuadre (con 4:5 se recorta).
- **Resolución al hacer zoom** (Ajustes → "Resolución al hacer zoom", `G.zres`): por defecto es **Fija**: al ampliar la vista no cambia de resolución, así se mueve fluida aunque se vea más pixelada. El botón **Afinar** (se marca cuando el zoom pide más o menos píxeles que los dibujados) vuelve a dibujar una sola vez con la resolución de ese zoom (`refine()` en `zoom.js`); **Fit** vuelve a la normal. **Automática** conserva el comportamiento anterior (se redibuja sola a 1,5×, 2× y 3×) y esconde el botón.
- **La IA no se recalcula al cambiar la resolución:** la clave con la que `render.js` decide si hay que volver a pedir un mapa de profundidad o de segmentación (`mkey`, que llega a las capas como `f.inKey`) ya no incluye el tamaño de la vista previa. Zoom, **Afinar**, **Fit**, el autoajuste de calidad o girar el teléfono redibujan los efectos pero el mapa se queda con la resolución con la que se calculó, aunque la caché de mapas esté apagada. Lo que sí lo recalcula: cambiar el archivo, el encuadre, las capas de arriba o los parámetros de la IA. `ML.calls` cuenta cuántas veces corrió cada modelo (se ve con `?debug`).

### Escritorio (Chrome y Firefox en una computadora)
- Con mouse (`(hover: hover) and (pointer: fine)`) el cuerpo lleva la clase `desk`: los textos cambian "tocá" por "hacé clic en" y "teléfono" por "computadora" (un `MutationObserver` al final de `app.js`), y aparecen estados de hover y la ayuda de atajos en la pantalla inicial.
- Atajos: espacio reproduce; ←/→ avanzan un cuadro (Shift: 1 s); O mantenida muestra el original; Ctrl+Z / Ctrl+Shift+Z (o Ctrl+Y) deshacen y rehacen; Ctrl+D duplica la capa abierta; Ctrl+O abre archivos; Esc cierra el editor de capa, el editor de punto/recorte o el resultado. En los editores: ←/→ cuadro, Shift+←/→ keyframe, espacio reproduce o detiene, +/− eligen Sumar/Restar en el recorte, la rueda hace zoom (en el recorte, alrededor del cursor).
- Se pueden soltar fotos y videos sobre la ventana (un `.json` se importa como looks) y pegar imágenes con Ctrl+V.
- Con 1500 px o más el panel mide 480 px; con 2200 px, 540 px.
- Codificador de video colgado: algunos codificadores por hardware viejos (Intel HD 4000 en Windows) aceptan la configuración y nunca devuelven cuadros. `encGuard` (en `media.js`) le pone un límite a cada `add` (30 s el primero, 15 s los demás) y a `finalize` (45 s); si se pasa, guarda `prefer-software` en `localStorage` (`turing-studio-enc-v1`) y la exportación y la medición reintentan con el codificador por software. Ajustes muestra cuál se usa.

### Otros detalles

- **Compartir desde la galería:** abre la v2 (`./?shared=N`), que los lee con `takeShared`.
- **Sin conexión:** `sw.js` guarda la app (red primero) y las librerías con versión fija del CDN (caché primero). Los `.onnx` no pasan por el service worker: los guarda la app.
- **Depuración:** con `?debug` queda `window.__studio` (`stack`, `items`, `select`, `runExport`, `applyLook`…) para la consola o Playwright.

---

## `export-video.js`

Lo usan YOLO, Vision y Studio v1 (la v2 exporta con Mediabunny, ver arriba). `FrameExport.run(o)` devuelve `{blob, codec, audio, frames}` o `null` si se canceló.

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
- Motor en YOLO, Vision y Studio v1: WebGPU si el navegador tiene adaptador; si no, WebAssembly con `ort.env.wasm.proxy = true` (la inferencia corre en un worker). Con el proxy el buffer de entrada se transfiere y queda vacío: hay que crear uno nuevo por inferencia. Studio v1 crea las sesiones de a una y, en GPU, prueba una inferencia con límite de 30 s antes de usarla. Studio v2: ver [IA](#ia-mljs).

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

Necesita Playwright con Chromium (en los entornos de Claude Code en la nube ya está instalado). Carga las cuatro apps y, con una foto y un video generados en el mismo navegador:

- **Studio v1** (`/studio/v1.html`): recorre los looks, los modos de Manchas y los rellenos, el editor de punto y el de objetos, el clavado, los efectos de tiempo, y exporta una foto y un video con estabilización + hyperlapse 2× + Vigilancia.
- **Studio** (`/studio/`, la v2): recorre los looks, arma *Profundidad → Pixel sorting guiado*, agrega un Glitch como guía, duplica, reordena y deshace, exporta una foto; abre el editor de punto (pone el punto, trackea, corta y deshace), clava al centro con los tres rellenos y abre el editor de objetos; recorre los looks y variantes de los efectos de tiempo y de profundidad y hace una vista previa con slit-scan; hace la vista previa borrador y exporta un video, usa la cámara simulada (foto y video) y revisa Ajustes.

Falla si aparece un error de JavaScript. Tarda ~3 minutos. Las capturas quedan en `tools/.cache/shots/`. El service worker se bloquea en la prueba (las librerías locales no llegarían a sus pedidos).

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
- **Sin GPU** todo es lento: Vision con profundidad ~1,3 s por cuadro (0,3 s en la v2 con aislamiento); Studio con clones ~0,7 s por cuadro; el análisis de movimiento ~3 s por segundo de video. Si se va de la app, Chrome frena el proceso (se pide `wakeLock` para que no se apague la pantalla).
- Clones: funcionan mejor con el teléfono quieto y alguien que se mueva bastante; si las copias quedan tapadas por el sujeto, más desfase.
- Clavar un punto que pasa cerca del borde exige mucho zoom o completar los bordes.
- En hyperlapse el video sale sin audio.
- Las exportaciones se arman en memoria (`ArrayBufferTarget` en la v1, `BufferTarget` en la v2): videos muy largos pueden quedarse sin memoria en el teléfono.
- **Firefox:** sin WebGPU ni WebCodecs en Android. En la v2, IA en CPU y exportación grabando (más lenta y sin audio).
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

- **Probar todo en el teléfono** y ajustar valores por defecto con material real (viajes, gente, carteles).
- **Traer a Studio** la segmentación de Vision como capa y como máscara (retrato, recorte).
- **Manchas** a partir de detecciones de YOLO o de la máscara de segmentación; zona de interés para la detección.
- **Más looks de imagen:** tramado 1 bit, ASCII, LUTs `.cube`.
- **Mejorar la imagen del teléfono:** reducción de ruido y mejora de resolución con un modelo chico.
- **Pasar a la v2** los editores de punto y de objetos, el clavado al centro y los efectos de tiempo de la v1 (como capas: slit-scan y desplazamiento temporal leen un historial de cuadros; profundidad y movimiento ya son guías), y después hacerla `index.html`.
- **Pixel sorting en GPU** (ordenamiento bitónico por tramos) para que sea liviano en video y en la cámara.
- Exportar videos largos directo a un archivo (`StreamTarget` + File System Access) en vez de en memoria.
- Audio en hyperlapse (acelerado o un fragmento elegido).
