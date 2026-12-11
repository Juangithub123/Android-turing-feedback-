# Turing Studio v1 (versión anterior)

App para darle una identidad visual a fotos y videos ya sacados con la cámara del teléfono, y exportarlos listos para Instagram. Se instala como app en Android (PWA) y aparece en el menú **Compartir** de la galería.

> **Esta es la versión anterior (v1)**, guardada en [`v1.html`](v1.html) por las dudas. La app principal ahora es la nueva ([`index.html`](index.html), su uso en [README.md](README.md)), que tiene todo lo de esta (editores, clavado, efectos de tiempo) más capas reordenables y cámara en vivo.

## Uso

1. Abrí `…/studio/v1.html` en Chrome para Android (la app instalada y **Compartir** abren la versión nueva).
2. Desde la galería: elegí una o varias fotos o videos → **Compartir** → **Studio**. También podés usar **+ Abrir** dentro de la app.
3. Elegí un **look**, ajustá las **capas**, el **formato** (4:5, 1:1, 9:16, 16:9 u original) y arrastrá la imagen para mover el encuadre. Mantené apretado para ver el original.
4. **Exportar** → **Compartir** (directo a Instagram o a la galería) o **Descargar**. Con varios archivos cargados, **Exportar todas con este look** arma el carrusel completo y lo comparte de una vez.

En video: recortá el inicio y el fin, elegí 24, 30 o 60 fps y usá **Vista previa renderizada** para ver el resultado en baja resolución (con los clones incluidos) antes de exportar en calidad final. La exportación es cuadro por cuadro, con el audio original.

## Capas

- **Revelado:** exposición, contraste, luces, sombras, temperatura, tinte, saturación, desvanecer, blanco y negro y tono partido.
- **Película:** grano (cantidad y tamaño), halación, difusión, viñeta y nitidez.
- **Riso / desfase:** tintas RGB corridas, o duotono riso con dos tintas sobre papel, desfase con ángulo y semitono opcional.
- **Clones** (video): **Ver y elegir objetos** muestra lo detectado en cada cuadro y qué se va a clonar (pintado). Tocá un objeto para sumarlo; tocá uno elegido para quitarlo o cortarlo desde ese momento. **Detectar todo el video** sigue a los elegidos para revisarlos en la línea de tiempo antes de procesar. Recorta personas u objetos con YOLO11n-seg (el modelo de `../vision/`) y los repite con desfase de tiempo; copias, desfase, opacidad, color por copia (tintas riso, ámbar, arcoíris), corrimiento, mezcla y desvanecido.
- **Archivo:** fecha y hora, coordenadas GPS (leídas del EXIF de las fotos y de los metadatos de los videos), código de tiempo, marcas de esquina y texto propio.

- **Manchas:** detecta y sigue manchas. Funciona en la vista previa en vivo.
  - **Qué detectar:** movimiento (con memoria que deja estela), luces, sombras, rango de luz (desde/hasta), color (tono, tolerancia y saturación mínima; **Tomar color de la imagen** lo elige tocando), saturación o bordes. Se puede invertir la selección.
  - **Limpieza y seguimiento:** detalle de la detección, desenfoque previo, limpiar ruido, unir pedazos, tamaño mínimo y máximo, cantidad, salto máximo entre cuadros, persistencia (cuántos cuadros sobrevive una mancha perdida) y suavizado.
  - **Forma y color:** esquinas, recuadro, círculo, contorno real de la mancha, mira o sin forma; ver la máscara como celdas o suave; un color o uno por mancha.
  - **Relleno** (con forma de caja o de la mancha): invertir, pixelar, teñir, desenfocar, glitch, lupa o foco (oscurece lo de afuera).
  - **Uniones y estelas:** cadena, vecinos, red, plexus (se desvanece con la distancia) o al centro; estela del recorrido de cada mancha.
  - **Etiquetas:** número, número y posición, o todo (área y velocidad), con prefijo propio y tamaño; panel de datos con la lista de manchas.

### Efectos de tiempo (solo video, se ven al reproducir)

- **Detección de movimiento:** compara cada cuadro con el de hace un rato, con un fondo aprendido o con el primer cuadro. Se ajustan umbral, tiempo comparado, limpieza y fade. Muestra la máscara, solo lo que se mueve o el movimiento acumulado (con fade o sin borrar) sobre negro, blanco, el video o el fondo quieto.
- **Slit-scan:** imagen barrida (vertical, horizontal, diagonal o radial) o rendija fija, con duración y franjas.
- **Desplazamiento temporal:** el atraso depende de la profundidad, las luces, las sombras, el movimiento o un ruido.
- **Estelas y exposición:** de movimiento, larga exposición, luces (light trails), claras u oscuras; con duración o sin borrar.

### Profundidad y píxeles (fotos y video)

- **Profundidad:** niebla, foco, curvas de nivel, mapa, recorte, relieve y escáner.
- **Pixel sorting:** dirección, clave (luz, tono, saturación), rango, largo e irregularidad.

**Aplicar en** limita una capa a lo que se mueve, lo quieto, lo cercano o lo lejano. También está en Revelado, Película y Riso.

## Tiempo y movimiento (pestaña Capas, en videos)

**Armar hyperlapse** activa velocidad, clavado y estabilización, y abre el editor para elegir el punto. Cada paso es una capa aparte, en este orden:

1. **Velocidad:** 2× a 32×, sin audio.
2. **Trackeo de punto:** **Solo los que quedan** trackea nada más que los cuadros del video acelerado (rápido, con saltos más grandes); 5 a 30 por segundo agrega intermedios y se pierde menos.
  - Tocá la imagen sobre lo que querés seguir. El recuadro chico es **lo que se sigue** y el punteado es el **área de búsqueda**; los dos se agrandan desde su esquina o con los deslizadores.
  - **Keyframes (◆):** se agrega uno cada vez que movés el punto a mano, en cualquier momento del clip. Tocá un rombo en la línea de tiempo (o **‹ ◆** / **◆ ›**) para elegirlo; **Quitar ◆** lo borra.
  - **Trackear ▶** o **◀ Trackear** siguen el punto a la vista hasta el próximo keyframe. **Trackear desde** elige el arranque: el **último ◆** que pusiste, el **◆ elegido** o el **cursor**. Solo se reemplaza lo que se va encontrando; lo demás queda como estaba.
  - **Si se pierde:** **Seguir e interpolar** sigue buscando y, cuando lo reencuentra, completa el hueco (en curva o recta); **Frenar** se detiene ahí.
  - **Línea de tiempo:** turquesa bien, ámbar dudoso, violeta interpolado, rojo sin punto. El rombo ámbar es desde donde va a arrancar. **Ir a lo dudoso** salta al próximo tramo con problemas.
  - **Cortar ▶** y **◀ Cortar** borran desde el cuadro actual; **Deshacer** lo recupera.
3. **Interpolar y suavizar:** completa los huecos (curva o recta) y suaviza el recorrido. En 0% el punto queda clavado.
4. **Clavar al centro:** el punto queda fijo en el centro todo el video. **Zoom máximo** limita cuánto se amplía; si falta imagen en los bordes, se completa con espejo, desenfoque o negro. La app dice qué zoom haría falta para no completar nada.
5. **Estabilizar cámara:** sin punto corrige temblor, giro y zoom; con el punto clavado, solo giro y saltos de zoom. Se analiza al exportar, o con **Analizar cámara**.
6. **Mezcla de cuadros:** promedia cuadros salteados para dar desenfoque de movimiento.
7. **Marcador:** mira, esquinas o punto, con estela y etiqueta.

## Looks incluidos

Natural+, Tibio, Tibio corrido, Archivo, Archivo riso, Vigilancia, Red de luces, Mosaico, Rastreo color, Cronos, Cronos riso y Riso ámbar. Los looks propios se guardan en el teléfono con **Guardar look actual**.

## Notas

- Chrome no abre fotos HEIC: si tu cámara las guarda así, cambiala a JPEG.
- Para que aparezcan las coordenadas, la cámara tiene que tener activada la ubicación.
- Los clones funcionan mejor con el teléfono quieto (trípode o apoyado).
