# Turing Studio

App para darle una identidad visual a fotos y videos (ya sacados o en vivo con la cámara) y exportarlos listos para Instagram: **capas reordenables** como Photoshop o Snapseed, guías y máscaras, seguimiento de punto, clones, efectos de tiempo y de profundidad. Se instala como app en Android (PWA) y aparece en el menú **Compartir** de la galería.

> **Versión anterior:** la v1 sigue en [`v1.html`](v1.html) por las dudas (su uso, en [README-v1.md](README-v1.md)); desde acá se abre con **Ajustes → Abrir la versión anterior (v1)**. Guarda sus looks aparte; los looks guardados en la v1 se importan solos la primera vez que se abre esta versión.

## Uso

1. Abrí `…/studio/` en Chrome para Android y, desde el menú ⋮, **Agregar a la pantalla principal** (o **Instalar app**). La primera vez la página se recarga sola una vez: así la IA puede usar varios núcleos.
2. Tocá **+** (Abrir) para elegir fotos o videos, o **◉** (Cámara). También podés elegir fotos o videos en la galería → **Compartir** → **Studio**.
3. Elegí un **look** y ajustá sus **capas**. Mantené apretada la imagen para ver el original; arrastrala para mover el encuadre; tocala para pausar o reproducir.
4. **Exportar** → **Compartir** (directo a Instagram o a la galería) o **Descargar**. Con varios archivos, **Exportar todas con este look** arma el carrusel completo.

## Capas

Las capas se aplican **de arriba hacia abajo**, como en Photoshop o Snapseed. Arrastrá desde **≡** (o usá ▲▼) para cambiar el orden, tocá **●** para apagar una, y tocá su nombre para editarla. **⧉** duplica la capa justo debajo, con todos sus parámetros, animaciones, mezcla y máscara (también está **Duplicar** en el editor): sirve para corrección por zonas, por ejemplo dos Revelados con máscaras distintas, o para probar una variante de un efecto. En el editor, **Subir**, **Bajar** y **Eliminar**. **↶ ↷** deshacen y rehacen.

Cada capa tiene, además de sus controles:

- **Mezcla:** opacidad y modo (normal, trama, multiplicar, superponer, luz suave, sumar, aclarar, oscurecer, diferencia, color, luminosidad).
- **Máscara · dónde se aplica:** en toda la imagen, según su propia luz, o según una **guía** de más arriba, con **Desde**, **Hasta**, **Suavidad** e **Invertir**.
- **Salida:** *Cambia la imagen* o **Solo guía (no se ve)**. Cualquier capa puede pasar a ser guía: un Glitch invisible que después usa un Pixel sorting, por ejemplo. **Ver la guía en la vista previa** muestra el mapa.
- **∿ Animar:** cada deslizador se puede animar (seno, triángulo, rampa, cuadrada, ruido o saltos) con velocidad, amplitud y fase. En una foto, las capas animadas la convierten en video al exportar.

### Conectar capas

- **∿ en cualquier control** elige qué lo mueve: **Onda**, **Mapa** (cambia en cada zona según una guía), **Valor** (manchas, cuánto ocupa una guía, punto trackeado, avance del video, control de grupo) o **Keyframes** (andá a otro momento y mové el control: se agrega solo).
- **Entrada:** de dónde lee la capa: lo de arriba, el original, el **cuadro anterior** (feedback) u otra capa.
- **Grupos:** **Agrupar con la de abajo** junta capas que se apagan, se mezclan y se enmascaran como una sola, con tres controles propios.
- **Transformar:** escala, giro, mosaico y caleidoscopio; con *Cuadro anterior* hace túneles.
- Looks de ejemplo: *Tramado por distancia* y *Túnel*.

### Novedades de 3.2

- **Dirección del movimiento.** Los mapas de IA se calculan cada tantos cuadros y en el medio se mueven con la imagen. *Dirección del movimiento* y *Luz según la forma* son guías nuevas.
- **Personas y objetos** le da un número a cada uno: se puede elegir el 1.º, el 2.º, etc., y usar su posición, tamaño o velocidad como señal.
- **Manchas** puede seguir los objetos de la IA, y verse como máscara para usarla de guía.
- **Efectos nuevos:** Partículas, Datamosh, Desenfoque de movimiento, Riso por tintas, Sorting por contornos, Curvas y LUT (.cube 3D).
- **Tramado:** ruido azul, punto redondo, trazos cruzados, Floyd–Steinberg, Atkinson, letras y paletas propias.
- **Slit-scan y Desplazar en el tiempo** tienen forma y curva; **Estelas** cambia de color con la edad; **Glitch** puede limitarse a una guía.

### Proyectos

La pestaña **Proyecto** guarda solo mientras trabajás. **Guardar en un archivo** arma un `.turing` para seguir en otro equipo.

### Guías

Calculan un mapa que no se ve: lo usan las capas de **abajo** como máscara, para ordenar píxeles, desplazar o detectar manchas.

- **Profundidad** (IA): modelo **rápido** (MiDaS small, 17 MB) o **preciso** (Depth Anything V2, 27 MB); rango **Lejos desde / Cerca hasta**, curva, invertir, suavizado espacial y en el tiempo, y **Calcular cada** N cuadros en video.
- **Guardar los mapas** (Profundidad y Personas y objetos, prendido de entrada): cada mapa se guarda según el cuadro de origen y el encuadre, no según las capas de arriba. Mover la capa, duplicarla, cambiar otros efectos, volver a pasar por un cuadro del video o exportar usan el mapa guardado sin volver a correr la IA (hasta unos 80 MB; se descartan primero los más viejos). **Recalcular mapas** en el editor los borra y los vuelve a calcular. En la cámara en vivo no se guardan.
- **Personas y objetos** (IA, YOLO11n-seg): qué segmentar (personas, todo lo detectado, el más grande o **elegido a mano**), confianza, borde suave, agrandar. Reconoce las 80 categorías de COCO; para cualquier otra cosa, **Elegir tocando la imagen** (ver *Recorte tocando la imagen*).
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
- **Tiempo** (video y cámara):
  - **Eco:** estela con zoom, giro, corrimiento y tono por cuadro.
  - **Clones:** copias del sujeto con desfase de tiempo. Qué clonar: personas, el objeto más grande, todo, o **los elegidos en el editor** (ver *Clones: elegir qué se clona*). Confianza mínima y detalle de la detección.
  - **Slit-scan:** cada franja de la imagen muestra otro momento. Barrido o **rendija** (una sola línea desplegada en el tiempo); eje vertical, horizontal, diagonal o radial; duración, franjas, invertir.
  - **Tiempo por guía:** cada zona muestra otro momento según una guía (con Profundidad, lo lejano llega más tarde), lo oscuro, lo claro o ruido.
  - **Solo lo que se mueve:** deja ver lo que se mueve y acumula su recorrido. Muestra el acumulado, la máscara o solo el ahora, sobre negro, blanco, el video o el fondo quieto. Compara con hace un momento, un fondo aprendido o el primer cuadro; umbral, suavidad, limpieza, agrandar, memoria (o infinita) y qué gana al superponerse.
  - **Estelas:** de movimiento, larga exposición, estelas de luz, lo claro o lo oscuro; duración (o infinita), brillo y cantidad.
- **Profundidad:** **Efectos de profundidad** sobre una guía Profundidad: niebla, foco (desenfoque según la distancia), curvas de nivel, mapa de color (6 paletas), recorte, relieve y escáner, con distancia, rango y velocidad.
  - **Luz extrema:** looks muy gráficos con una guía Profundidad (volumen y planos) y, opcional, una guía Personas y objetos (qué es el sujeto; sin ella se recorta por distancia con **Corte**). Estilos: **Cuartos de color** (planos de luz saturada que se mezclan en las paredes inclinadas, con las personas en silueta), **Riso** (el sujeto con un degradé violeta-rojo-naranja y punteado sobre un fondo plano) e **Inflado brillante** (volumen tipo globo o cromo con brillo especular y halo de color en el fondo). Tono, variedad de color, volumen, brillo, fondo, halo, grano y giro de colores en el tiempo. Looks: *Cuartos de luz*, *Flor riso*, *Inflado brillante*. Para una flor o cualquier cosa que la segmentación no reconoce: guía Personas y objetos con **Elegir tocando la imagen**, o recortar por distancia.
- **Superposición:** Manchas (detecta y sigue movimiento, luz, color, bordes o una guía; formas, rellenos, uniones, estelas, etiquetas) y Archivo (fecha, GPS, código de tiempo, marcas, texto).

## Vista previa rápida

- **Vista: auto** (abajo a la izquierda) baja la resolución si el teléfono no llega y la sube cuando sobra. Tocala para fijar **rápida**, **normal** o **máxima**.
- La IA corre aparte: la imagen no se traba mientras calcula, y muestra el último mapa listo.
- En la pestaña **Video**: **Borrador ultra rápido** (360 px a 12 cuadros por segundo, la IA cada 2 cuadros) y **Media** (540 px a 24) renderizan el tramo con todas las capas, incluidos los clones, para ver el resultado real antes de exportar.
- **Ajustes → Medir este teléfono** prueba la GPU, la IA (en GPU y CPU) y la codificación de video, y con **Aplicar recomendaciones** elige la resolución de la vista previa y dónde corre cada modelo. **Copiar resultados** sirve para compartir la medición.

## Video y movimiento

En la pestaña **Video**:

- **Posición, inicio y fin** del tramo, 24, 30 o 60 cuadros por segundo, y la vista previa renderizada (borrador o media).
- **1 · Velocidad:** hyperlapse 2× a 16× con **mezcla de cuadros**. **Armar hyperlapse** deja listo velocidad + punto clavado + giro corregido y, si falta el punto, abre el editor.
- **2 · Seguimiento de punto:** **Elegir y trackear punto** abre el editor de punto (ver abajo). *Qué cuadros trackear*: solo los que quedan en el video acelerado (más rápido) o 5 a 30 por segundo (se pierde menos).
- **3 · Interpolar y suavizar:** completa los huecos con curva o recta; el suavizado deja pasar el temblor de la cámara (en 0% el punto queda clavado).
- **4 · Clavar al centro:** el punto no se mueve. Usa un zoom fijo en todo el video (hasta el **Zoom máximo**); lo que falte en los bordes se completa con **espejo**, **desenfoque** o **negro**. La nota dice qué zoom usa y cuánto necesitaría para no completar.
- **5 · Estabilizar cámara:** temblor, giro y zoom, con suavizado y margen. Con el punto clavado corrige solo el giro y los saltos de zoom. Se analiza al exportar, o antes con **Analizar cámara**.
- **6 · Marcador:** mira, esquinas o punto, con estela y etiqueta.
- La exportación decodifica y codifica con el hardware del teléfono (WebCodecs) y copia el audio original sin recodificarlo (solo a velocidad normal). En navegadores sin WebCodecs (Firefox) se graba cuadro por cuadro con MediaRecorder, más lento y sin audio.

### Editor de punto

Ocupa toda la pantalla. Tocá la imagen sobre algo con contraste (un borde, una esquina, un cartel) y **Trackear ▶** (o **◀ Trackear** hacia atrás). La línea de tiempo muestra la confianza de cada cuadro (turquesa bien, ámbar dudoso, violeta interpolado, rojo sin punto) y los **keyframes** (◆, los puntos puestos a mano).

- Si se corre: **■ Detener**, volvé atrás, arrastrá el punto para corregirlo (aparece una lupa) y seguí. **Ir a lo dudoso** salta al próximo tramo con baja confianza.
- **Trackear desde:** el último ◆, el ◆ elegido (tocá un rombo) o el cursor. **◆◀ ▶◆** saltan entre keyframes; **Borrar ◆** quita el de este cuadro.
- **◀ Cortar / Cortar ▶** borran el trackeo hasta acá o desde acá. **Deshacer** vuelve atrás cualquier cambio.
- Arrastrá los círculos del recuadro para cambiar el **tamaño del punto** y el **área de búsqueda**. También: qué hacer si se pierde (seguir e interpolar o frenar), exigencia y **Zoom** para ver de cerca.
- **Listo** (o el botón Atrás del teléfono) vuelve a la app.

### Clones: elegir qué se clona

**Video → Elegir qué se clona** (o **Elegir objetos en el video** en la capa Clones) abre el editor de objetos y agrega la capa Clones si no está. Detecta en cada cuadro: tocá un objeto para sumarlo (cada elegido tiene su color y se sigue solo en el resto del video). Tocá uno elegido para seleccionarlo y **Quitar**lo, o **Cortar** desde acá o hasta acá si después agarra otra cosa. **Detectar todo el video** revisa el tramo entero; si no, lo que falte se detecta al exportar.

### Recorte tocando la imagen

En la guía **Personas y objetos**, **Elegir tocando la imagen** abre el editor de recorte (foto o video) y pone la guía en *Elegido a mano*. Usa **MobileSAM** (Segment Anything liviano, 45 MB la primera vez, Apache-2.0, tomado del paquete `@geti-ui/smart-tools`): recorta lo que toques, sea lo que sea.
- **Tocar** suma una zona; con **− Restar**, tocar saca lo que sobra; tocar un punto que ya está lo quita. Con un solo toque se queda con el objeto entero que contiene el punto (la flor, no un pétalo); con más puntos, afina.
- Cada cuadro se **lee** una vez (la parte lenta: unos segundos en CPU, menos en GPU) y después cada toque tarda una fracción de segundo.
- En video, cada cuadro con puntos es un **keyframe** (rombo en la línea de tiempo). **Trackear ▶/◀** lleva el recorte cuadro a cuadro (caja y punto de la máscara anterior más la máscara misma) hasta el próximo keyframe, el final, o hasta que se pierde (cambio brusco de tamaño o poca confianza). Si se corre: **Detener**, tocá para corregir ese cuadro (queda como keyframe) y seguí.
- **◀ Cortar / Cortar ▶** borra el recorte hacia un lado, **Borrar ◆** quita un keyframe, **Ir a lo dudoso** salta a lo que tiene poca confianza o no tiene recorte, **Deshacer** vuelve atrás y **Zoom** acerca al último punto.
- **Qué cuadros recortar** (30, 15, 10, 5 o 2 por segundo): entre dos cuadros recortados la máscara se funde. Más cuadros sigue mejor lo rápido pero tarda más.
- El recorte se guarda sobre el cuadro original: se encuadra igual que la imagen (zoom, giro, estabilización, espejo) y lo usa la exportación.

## Cámara en vivo

Tocá **◉**: las capas se aplican sobre la cámara en tiempo real. **⟲** cambia de cámara; el botón grande saca una foto procesada a resolución completa (el original queda en la tira para volver a editarlo); **●** graba video con el efecto y el micrófono. En la cámara conviene un look liviano: las capas de IA bajan la fluidez.

## Navegadores

- **Chrome** para Android: todo. La IA usa la GPU (WebGPU) en Android 12 o más nuevo con GPU Qualcomm o ARM (con PowerVR, como el Moto G22, desde Android 16); si falla o tarda, pasa sola a la CPU y lo recuerda.
- **Brave:** igual que Chrome (es el mismo motor). Si los escudos bloquean algo, desactivalos para este sitio.
- **Firefox:** funciona sin WebGPU ni WebCodecs: la IA corre en la CPU y el video se exporta grabando (más lento, sin audio).

## Notas

- Chrome no abre fotos HEIC: si tu cámara las guarda así, cambiala a JPEG.
- Para que aparezcan las coordenadas, la cámara tiene que tener activada la ubicación.
- Los modelos se bajan la primera vez que se usan (12 a 27 MB) y quedan guardados. **Ajustes → Borrar modelos descargados** libera ese espacio.
- La app funciona sin conexión una vez abierta con conexión (los modelos, si ya se bajaron).
