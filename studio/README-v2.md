# Turing Studio v2 (en prueba)

Nueva versión de Studio, con **capas reordenables** como Photoshop o Snapseed, **cámara en vivo** con efectos y exportación más rápida. Está en [`v2.html`](v2.html) y convive con la v1 ([`index.html`](index.html), su uso en [README.md](README.md)), que sigue siendo la app instalada: desde la v1 se llega con **Formato → Probar Studio v2**, y desde la v2 se vuelve con **Ajustes → Abrir Studio v1**. Todavía no tiene los editores de punto y de objetos, el clavado al centro ni los efectos de tiempo de la v1.

## Uso

1. Abrí `…/studio/v2.html` en Chrome para Android. La primera vez la página se recarga sola una vez: así la IA puede usar varios núcleos.
2. Tocá **+** (Abrir) para elegir fotos o videos, o **◉** (Cámara). (Compartir desde la galería abre la v1.)
3. Elegí un **look** y ajustá sus **capas**. Mantené apretada la imagen para ver el original; arrastrala para mover el encuadre; tocala para pausar o reproducir.
4. **Exportar** → **Compartir** (directo a Instagram o a la galería) o **Descargar**. Con varios archivos, **Exportar todas con este look** arma el carrusel completo.

## Capas

Las capas se aplican **de arriba hacia abajo**, como en Photoshop o Snapseed. Arrastrá desde **≡** (o usá ▲▼) para cambiar el orden, tocá **●** para apagar una, y tocá su nombre para editarla. En el editor: **Duplicar** (para corrección por zonas, por ejemplo dos Revelados con máscaras distintas), **Subir**, **Bajar** y **Eliminar**. **↶ ↷** deshacen y rehacen.

Cada capa tiene, además de sus controles:

- **Mezcla:** opacidad y modo (normal, trama, multiplicar, superponer, luz suave, sumar, aclarar, oscurecer, diferencia, color, luminosidad).
- **Máscara · dónde se aplica:** en toda la imagen, según su propia luz, o según una **guía** de más arriba, con **Desde**, **Hasta**, **Suavidad** e **Invertir**.
- **Salida:** *Cambia la imagen* o **Solo guía (no se ve)**. Cualquier capa puede pasar a ser guía: un Glitch invisible que después usa un Pixel sorting, por ejemplo. **Ver la guía en la vista previa** muestra el mapa.
- **∿ Animar:** cada deslizador se puede animar (seno, triángulo, rampa, cuadrada, ruido o saltos) con velocidad, amplitud y fase. En una foto, las capas animadas la convierten en video al exportar.

### Guías

Calculan un mapa que no se ve: lo usan las capas de **abajo** como máscara, para ordenar píxeles, desplazar o detectar manchas.

- **Profundidad** (IA): modelo **rápido** (MiDaS small, 17 MB) o **preciso** (Depth Anything V2, 27 MB); rango **Lejos desde / Cerca hasta**, curva, invertir, suavizado espacial y en el tiempo, y **Calcular cada** N cuadros en video.
- **Personas y objetos** (IA, YOLO11n-seg): qué segmentar, confianza, borde suave, agrandar.
- **Movimiento**, **Luz o color**, **Bordes** y **Degradado** (lineal o radial, para tilt-shift).

Ejemplo: *Profundidad (Lejos 20%, Cerca 70%) → Pixel sorting guiado por Profundidad → Revelado*. El sorting solo ordena la franja de distancia elegida y el revelado se aplica encima de todo.

### Efectos

- **Color:** Revelado (exposición, contraste, luces, sombras, blancos, negros, temperatura, tinte, saturación, intensidad, desvanecer, blanco y negro con filtro, tono partido).
- **Película y óptica:**
  - **Grano:** cantidad, tamaño, aspereza, color, respuesta, más en sombras, cambia o no en cada cuadro.
  - **Halación:** cantidad, umbral y su suavidad, radio, color, halo alrededor, saturación.
  - **Glow:** brillo, Pro-Mist o niebla; cantidad, umbral, suavidad, radio, tono, saturación.
  - **Dispersión:** aberración cromática radial (de lente) o lineal (prisma); cantidad, ángulo, centro limpio, calidad, espectro continuo, centro.
  - **Destello:** desde las luces de la imagen o desde un punto fijo; umbral, intensidad, fantasmas (cantidad, separación, tamaño, color), halo y su radio, estría anamórfica (largo, color) y rayos de estrella.
  - **Viñeta**, **Nitidez** y **Desenfoque** (gaussiano, de movimiento o radial: usalo con una máscara).
- **Impresión:** Riso / desfase (tintas corridas o duotono, semitono, papel) y Tramado (1 bit, Bayer, ruido o líneas, con tintas).
- **Glitch y sorting:**
  - **Glitch:** bloques, desplazamiento, RGB, líneas, ruido, posterizar, velocidad, semilla.
  - **Pixel sorting:** dirección (cualquier ángulo), ordenar por luz, tono, saturación o un canal; tramos por umbral, bordes, aleatorios o línea entera; largo y variación. Con guía: la guía decide los tramos, el orden, ambos, o se ordenan sus propios píxeles. **Movimiento:** respirar (umbral que sube y baja), girar, derretir o deriva, con velocidad y amplitud. **Detalle** completo, medio o rápido.
  - **Desplazar por guía:** corre, ondula o arrastra los píxeles según una guía.
- **Tiempo:** Eco (estela con zoom, giro, corrimiento y tono por cuadro) y Clones (copias del sujeto con desfase de tiempo; solo video).
- **Superposición:** Manchas (detecta y sigue movimiento, luz, color, bordes o una guía; formas, rellenos, uniones, estelas, etiquetas) y Archivo (fecha, GPS, código de tiempo, marcas, texto).

## Vista previa rápida

- **Vista: auto** (abajo a la izquierda) baja la resolución si el teléfono no llega y la sube cuando sobra. Tocala para fijar **rápida**, **normal** o **máxima**.
- La IA corre aparte: la imagen no se traba mientras calcula, y muestra el último mapa listo.
- En la pestaña **Video**: **Borrador ultra rápido** (360 px a 12 cuadros por segundo, la IA cada 2 cuadros) y **Media** (540 px a 24) renderizan el tramo con todas las capas, incluidos los clones, para ver el resultado real antes de exportar.
- **Ajustes → Medir este teléfono** prueba la GPU, la IA (en GPU y CPU) y la codificación de video, y con **Aplicar recomendaciones** elige la resolución de la vista previa y dónde corre cada modelo. **Copiar resultados** sirve para compartir la medición.

## Video y movimiento

- Recorte de inicio y fin, 24, 30 o 60 cuadros por segundo, y velocidad (hyperlapse 2× a 16× con mezcla de cuadros).
- **Estabilizar**, **Seguimiento de punto** (marcador con estela y etiqueta) y **Centrar encuadre** en el punto. El análisis se hace al exportar, o antes con **Analizar movimiento**.
- La exportación decodifica y codifica con el hardware del teléfono (WebCodecs) y copia el audio original sin recodificarlo. En navegadores sin WebCodecs (Firefox) se graba cuadro por cuadro con MediaRecorder, más lento y sin audio.

## Cámara en vivo

Tocá **◉**: las capas se aplican sobre la cámara en tiempo real. **⟲** cambia de cámara; el botón grande saca una foto procesada a resolución completa (el original queda en la tira para volver a editarlo); **●** graba video con el efecto y el micrófono. En la cámara conviene un look liviano: las capas de IA bajan la fluidez.

## Navegadores

- **Chrome** para Android: todo. La IA usa la GPU (WebGPU) en Android 12 o más nuevo con GPU Qualcomm o ARM; si falla o tarda, pasa sola a la CPU y lo recuerda.
- **Brave:** igual que Chrome (es el mismo motor). Si los escudos bloquean algo, desactivalos para este sitio.
- **Firefox:** funciona sin WebGPU ni WebCodecs: la IA corre en la CPU y el video se exporta grabando (más lento, sin audio).

## Notas

- Chrome no abre fotos HEIC: si tu cámara las guarda así, cambiala a JPEG.
- Para que aparezcan las coordenadas, la cámara tiene que tener activada la ubicación.
- Los modelos se bajan la primera vez que se usan (12 a 27 MB) y quedan guardados. **Ajustes → Borrar modelos descargados** libera ese espacio.
- La app funciona sin conexión una vez abierta con conexión (los modelos, si ya se bajaron).
