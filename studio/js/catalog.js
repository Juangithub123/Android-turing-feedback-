// Catálogo de capas: cada tipo declara sus parámetros. De acá salen la interfaz, los uniforms del shader,
// la animación de parámetros y los looks. Para agregar un efecto: definirlo acá y su shader en shaders.js
// (o su función en cpu.js si corre en la CPU).
import { parseISF, isfParams, isfDefaults } from "./isf.js";
import { ISF_EXAMPLES } from "./isfx.js";
import { deep, uid } from "./util.js";
import { PALETTES } from "./inks.js";

// ---------- paletas ----------
export const INKS = [["black", "Negro", "#1d1d1f"], ["blue", "Azul", "#0078bf"], ["pink", "Rosa flúor", "#ff48b0"], ["orange", "Naranja", "#ff6c2f"], ["amber", "Ámbar", "#ffb547"], ["yellow", "Amarillo", "#ffe800"], ["green", "Verde", "#00a95c"], ["teal", "Turquesa", "#00838a"], ["red", "Rojo", "#e1251b"], ["purple", "Violeta", "#765ba7"]];
export const PAPERS = [["cream", "Crema", "#f2ecdc"], ["white", "Blanco", "#fbfaf6"], ["gray", "Gris", "#d9d6cf"], ["black", "Negro", "#111113"]];
export const TONES = [["teal", "Turquesa", "#2f8f9a"], ["blue", "Azul", "#3b5bb5"], ["green", "Verde", "#4f8a4b"], ["amber", "Ámbar", "#ffb547"], ["orange", "Naranja", "#e8743b"], ["magenta", "Magenta", "#c0477e"]];
export const HUDCOLS = [["amber", "Ámbar", "#ffb547"], ["cream", "Crema", "#ece8dd"], ["black", "Negro", "#0b0b0d"], ["red", "Rojo", "#ff4d3d"]];
export const HALOCOLS = [["red", "Rojo", "#ff2a12"], ["orange", "Naranja", "#ff6a1a"], ["amber", "Ámbar", "#ffb547"], ["pink", "Magenta", "#ff3d8a"]];
export const LIGHTCOLS = [["white", "Blanco", "#ffffff"], ["warm", "Cálido", "#ffd8a8"], ["cool", "Frío", "#b8d4ff"], ["amber", "Ámbar", "#ffb547"], ["pink", "Rosa", "#ff9ed2"]];
export const STREAKCOLS = [["blue", "Azul", "#5a8cff"], ["amber", "Ámbar", "#ffb547"], ["white", "Blanco", "#ffffff"], ["teal", "Turquesa", "#4fe0d0"]];
export const BLENDS = [["normal", "Normal"], ["screen", "Trama"], ["multiply", "Multiplicar"], ["overlay", "Superponer"], ["soft", "Luz suave"], ["add", "Sumar"], ["lighten", "Aclarar"], ["darken", "Oscurecer"], ["difference", "Diferencia"], ["color", "Color"], ["luminosity", "Luminosidad"]];

export const CATS = [["color", "Color"], ["film", "Película y óptica"], ["print", "Impresión"], ["glitch", "Glitch y sorting"], ["move", "Mover y repetir"], ["time", "Tiempo"], ["depth", "Profundidad"], ["over", "Superposición"], ["isf", "Shaders ISF"], ["guide", "Guías"]];

// Tipos de parámetro: r = deslizador, c = chips, s = interruptor, x = texto, g = elegir guía.
// when: "k" (verdadero), "k=v", "k!v", "k>n", "a=v1|v2"; varias condiciones separadas por "&".
const R = (k, l, min, max, def, step = 0.01, f = null, extra = {}) => ({ k, l, t: "r", min, max, def, step, f, ...extra });
const C = (k, l, opts, def, extra = {}) => ({ k, l, t: "c", opts, def, ...extra });
const S = (k, l, def = false, extra = {}) => ({ k, l, t: "s", def, ...extra });
const X = (k, l, def = "", extra = {}) => ({ k, l, t: "x", def, ...extra });
const K = (k, l, def, extra = {}) => ({ k, l, t: "k", def, ...extra });
const G = (k, l, extra = {}) => ({ k, l, t: "g", def: "", ...extra });
const H = l => ({ t: "h", l }); // subtítulo dentro del editor

// kind: gpu (shader de una pasada), multi (varias pasadas en GPU), cpu (lee píxeles), overlay (dibuja en 2D), ml (modelo)
// time: el resultado cambia con el tiempo aunque la imagen sea fija (anima la foto y desactiva la caché)
// guide: por defecto la salida va a guía (no cambia la imagen)
export const DEFS = {
  grade: { name: "Revelado", cat: "color", kind: "gpu", cost: 1, desc: "exposición, contraste, color, tono partido", params: [
    R("exp", "Exposición", -2, 2, 0, 0.01, "ev"), R("con", "Contraste", -0.8, 0.8, 0, 0.01, "pm"),
    R("hi", "Luces", -1, 1, 0, 0.01, "pm"), R("sh", "Sombras", -1, 1, 0, 0.01, "pm"),
    R("wht", "Blancos", -1, 1, 0, 0.01, "pm"), R("blk", "Negros", -1, 1, 0, 0.01, "pm"),
    R("temp", "Temperatura", -1, 1, 0, 0.01, "pm"), R("tint", "Tinte", -1, 1, 0, 0.01, "pm"),
    R("sat", "Saturación", -1, 0.8, 0, 0.01, "pm"), R("vib", "Intensidad", -1, 1, 0, 0.01, "pm"),
    R("fade", "Desvanecer", 0, 1, 0), S("bw", "Blanco y negro"),
    C("bwf", "Filtro B/N", [["n", "Neutro"], ["r", "Rojo"], ["y", "Amarillo"], ["g", "Verde"], ["b", "Azul"]], "n", { when: "bw" }),
    R("split", "Tono partido", 0, 1, 0), C("shCol", "Sombras hacia", TONES, "teal", { when: "split>0" }), C("hiCol", "Luces hacia", TONES, "amber", { when: "split>0" }),
    R("bal", "Balance", -1, 1, 0, 0.01, "pm", { when: "split>0" })] },

  curves: { name: "Curvas", cat: "color", kind: "gpu", cost: 0.5, desc: "cinco puntos de luz, en general o por canal", params: [
    C("ch", "Canal", [["rgb", "Todos"], ["l", "Solo luz"], ["r", "Rojo"], ["g", "Verde"], ["b", "Azul"]], "rgb"),
    R("p0", "Negros", -0.5, 0.5, 0, 0.01, "pm"), R("p1", "Sombras", -0.5, 0.5, 0, 0.01, "pm"), R("p2", "Medios", -0.5, 0.5, 0, 0.01, "pm"), R("p3", "Luces", -0.5, 0.5, 0, 0.01, "pm"), R("p4", "Blancos", -0.5, 0.5, 0, 0.01, "pm")] },
  lut: { name: "LUT (.cube)", cat: "color", kind: "gpu", cost: 0.5, desc: "aplica una LUT de DaVinci, Premiere o la que tengas", params: [R("amt", "Intensidad", 0, 1, 1)] },

  grain: { name: "Grano", cat: "film", kind: "gpu", cost: 1, desc: "grano de película", params: [
    R("amt", "Cantidad", 0, 1, 0.3), R("size", "Tamaño", 0.6, 5, 1.6, 0.05, "x"), R("rough", "Aspereza", 0, 1, 0.5),
    R("chroma", "Color del grano", 0, 1, 0.15), R("resp", "Respuesta", 0, 1, 0.6, 0.01, null, { hint: "0 parejo · 1 más en los medios tonos" }),
    R("shad", "En sombras", 0, 1, 0.5), S("anim", "Cambia en cada cuadro", true)] },

  halation: { name: "Halación", cat: "film", kind: "multi", cost: 2, desc: "halo rojizo alrededor de las luces", params: [
    R("amt", "Cantidad", 0, 1.5, 0.45), R("thr", "Umbral", 0.3, 1, 0.7), R("knee", "Suavidad del umbral", 0, 0.5, 0.15),
    R("rad", "Radio", 0, 1, 0.5), C("col", "Color", HALOCOLS, "red"), R("ring", "Halo alrededor", 0, 1, 0.5, 0.01, null, { hint: "resta el centro: el halo queda alrededor de la luz" }),
    R("sat", "Saturación del halo", 0, 1, 0.8)] },

  glow: { name: "Glow", cat: "film", kind: "multi", cost: 2, desc: "brillo, difusión tipo filtro Pro-Mist o niebla", params: [
    C("mode", "Modo", [["glow", "Brillo"], ["mist", "Difusión"], ["fog", "Niebla"]], "glow"),
    R("amt", "Cantidad", 0, 1.5, 0.4), R("thr", "Umbral", 0, 1, 0.6, 0.01, null, { when: "mode=glow" }), R("knee", "Suavidad", 0, 0.5, 0.2, 0.01, null, { when: "mode=glow" }),
    R("rad", "Radio", 0, 1, 0.5), C("tint", "Tono", LIGHTCOLS, "white"), R("sat", "Saturación", 0, 1.5, 1)] },

  dispersion: { name: "Dispersión", cat: "film", kind: "gpu", cost: 1, desc: "aberración cromática y prisma", params: [
    C("mode", "Modo", [["radial", "Radial (lente)"], ["linear", "Lineal"]], "radial"),
    R("amt", "Cantidad", 0, 1, 0.3), R("ang", "Ángulo", 0, 360, 0, 1, "deg", { when: "mode=linear" }),
    R("center", "Centro limpio", 0, 1, 0.3, 0.01, null, { when: "mode=radial" }), R("steps", "Calidad", 3, 16, 8, 1, "int"),
    S("spec", "Espectro continuo", true), R("x", "Centro X", 0, 1, 0.5, 0.01, "pct", { when: "mode=radial" }), R("y", "Centro Y", 0, 1, 0.5, 0.01, "pct", { when: "mode=radial" })] },

  flare: { name: "Destello", cat: "film", kind: "multi", cost: 2, desc: "lens flare: fantasmas, halo y estrías", params: [
    C("src", "Origen", [["auto", "Luces de la imagen"], ["point", "Punto fijo"]], "auto"),
    R("x", "Posición X", 0, 1, 0.25, 0.01, "pct", { when: "src=point" }), R("y", "Posición Y", 0, 1, 0.3, 0.01, "pct", { when: "src=point" }),
    R("thr", "Umbral", 0.4, 1, 0.82, 0.01, null, { when: "src=auto" }), R("amt", "Intensidad", 0, 2, 0.8),
    R("ghosts", "Fantasmas", 0, 8, 4, 1, "int"), R("spacing", "Separación", 0.05, 1, 0.35), R("gsize", "Tamaño de fantasmas", 0.1, 1, 0.4, 0.01, null, { when: "src=point" }),
    R("halo", "Halo", 0, 1, 0.4), R("haloR", "Radio del halo", 0.1, 0.8, 0.45),
    R("streak", "Estría anamórfica", 0, 1, 0.4), R("slen", "Largo de estría", 0.1, 1, 0.6), C("scol", "Color de estría", STREAKCOLS, "blue"),
    R("chroma", "Color en fantasmas", 0, 1, 0.5), R("rays", "Rayos de estrella", 0, 12, 0, 1, "int", { when: "src=point" })] },

  vignette: { name: "Viñeta", cat: "film", kind: "gpu", cost: 0.5, desc: "oscurece o aclara los bordes", params: [
    R("amt", "Cantidad", -1, 1, 0.35, 0.01, "pm"), R("size", "Tamaño", 0, 1, 0.5), R("soft", "Suavidad", 0.05, 1, 0.5),
    R("round", "Redondez", 0, 1, 0.7), C("col", "Color", [["black", "Negro", "#000000"], ...HUDCOLS.filter(c => c[0] !== "black")], "black")] },

  sharpen: { name: "Nitidez", cat: "film", kind: "gpu", cost: 0.5, desc: "realza bordes y detalle", params: [
    R("amt", "Cantidad", 0, 2, 0.5), R("rad", "Radio", 0.5, 3, 1, 0.05, "x"), R("thr", "Proteger ruido", 0, 0.2, 0.02)] },

  blur: { name: "Desenfoque", cat: "film", kind: "multi", cost: 1.5, desc: "gaussiano, de movimiento o radial (usalo con máscara)", params: [
    C("mode", "Tipo", [["gauss", "Gaussiano"], ["motion", "Movimiento"], ["zoom", "Radial"]], "gauss"),
    R("rad", "Radio", 0, 1, 0.3), R("ang", "Ángulo", 0, 360, 0, 1, "deg", { when: "mode=motion" }),
    R("x", "Centro X", 0, 1, 0.5, 0.01, "pct", { when: "mode=zoom" }), R("y", "Centro Y", 0, 1, 0.5, 0.01, "pct", { when: "mode=zoom" })] },

  riso: { name: "Riso / desfase", cat: "print", kind: "gpu", cost: 1, desc: "tintas corridas, duotono, semitono", params: [
    C("mode", "Modo", [["rgb", "Tintas RGB corridas"], ["duo", "Duotono riso"]], "rgb"),
    R("off", "Desfase", 0, 24, 4, 0.5, "px"), R("ang", "Ángulo", 0, 360, 30, 1, "deg"),
    C("ink1", "Tinta 1", INKS, "blue", { when: "mode=duo" }), C("ink2", "Tinta 2", INKS, "orange", { when: "mode=duo" }),
    C("paper", "Papel", PAPERS, "cream", { when: "mode=duo" }), R("dens", "Densidad de tinta", 0.3, 1.5, 1, 0.01, null, { when: "mode=duo" }),
    S("half", "Semitono", false, { when: "mode=duo" }), R("hsize", "Punto", 3, 20, 7, 0.5, "px", { when: "mode=duo&half" }),
    R("tex", "Textura de papel", 0, 1, 0.5, 0.01, null, { when: "mode=duo" })] },

  dither: { name: "Tramado", cat: "print", kind: "gpu", cost: 0.6, desc: "puntos, ruido azul, difusión de error o letras, con tintas y paletas", params: [
    C("mode", "Patrón", [["b4", "Bayer 4×4"], ["b8", "Bayer 8×8"], ["ign", "Ruido"], ["line", "Líneas"], ["blue", "Ruido azul"], ["dot", "Punto redondo"], ["cross", "Trazos cruzados"], ["fs", "Floyd–Steinberg"], ["atk", "Atkinson"], ["ascii", "Letras"]], "b8"),
    R("px", "Tamaño de punto", 1, 16, 2, 0.5, "px"), R("levels", "Niveles", 2, 6, 2, 1, "int", { when: "colmode!pal&mode!ascii" }),
    C("ramp", "Letras", [["classic", "Clásicas"], ["blocks", "Bloques"], ["dots", "Puntos"], ["code", "Código"]], "classic", { when: "mode=ascii" }),
    C("colmode", "Color", [["ink", "Dos tintas"], ["orig", "Colores de la imagen"], ["pal", "Paleta"]], "ink"),
    C("ink1", "Tinta oscura", INKS, "black", { when: "colmode=ink" }), C("ink2", "Fondo", PAPERS.concat(INKS.slice(1)), "cream", { when: "colmode=ink" }),
    C("pal", "Paleta", PALETTES.map(p => [p[0], p[1]]), "riso", { when: "colmode=pal" }),
    K("c1", "Color 1", "#1d1d1f", { when: "colmode=pal&pal=own" }), K("c2", "Color 2", "#0078bf", { when: "colmode=pal&pal=own" }), K("c3", "Color 3", "#ff6c2f", { when: "colmode=pal&pal=own" }), K("c4", "Color 4", "#f2ecdc", { when: "colmode=pal&pal=own" }),
    R("bias", "Brillo", -0.5, 0.5, 0, 0.01, "pm"), S("inv", "Invertir")] },
  risosep: { name: "Riso por tintas", cat: "print", kind: "gpu", cost: 1.5, desc: "separa la imagen en 2 a 4 tintas de verdad, cada una con su trama y su corrimiento", params: [
    R("n", "Cantidad de tintas", 2, 4, 3, 1, "int"), C("ink1", "Tinta 1", INKS, "blue"), C("ink2", "Tinta 2", INKS, "pink"), C("ink3", "Tinta 3", INKS, "yellow", { when: "n>2" }), C("ink4", "Tinta 4", INKS, "black", { when: "n>3" }),
    C("paper", "Papel", PAPERS, "cream"), R("off", "Fuera de registro", 0, 24, 4, 0.5, "px"), C("screen", "Trama", [["none", "Lisa"], ["dots", "Puntos"], ["grain", "Grano"], ["lines", "Líneas"]], "grain"),
    R("hsize", "Tamaño de trama", 2, 20, 6, 0.5, "px", { when: "screen!none" }), R("dens", "Densidad de tinta", 0.3, 1.8, 1), R("tex", "Tinta despareja", 0, 1, 0.4)] },

  glitch: { name: "Glitch", cat: "glitch", kind: "gpu", cost: 1, time: true, desc: "bloques, RGB, líneas y ruido (también como guía invisible)", params: [
    R("amt", "Cantidad", 0, 1, 0.5), R("block", "Tamaño de bloque", 0.01, 0.3, 0.06), R("shift", "Desplazamiento", 0, 1, 0.35),
    R("rgb", "Separación RGB", 0, 1, 0.4), R("lines", "Líneas", 0, 1, 0.3), R("noise", "Ruido", 0, 1, 0.15),
    R("post", "Posterizar", 0, 1, 0), R("speed", "Velocidad", 0, 30, 8, 0.5, "hz"), R("seed", "Semilla", 0, 100, 7, 1, "int"),
    G("g", "Solo sobre", { hint: "opcional: los bloques saltan solo donde esta guía es clara (una persona, lo que se mueve…)" })] },

  // shader ISF: los parámetros salen de la cabecera del código (isfParams); p.code guarda el shader
  isf: { name: "Shader ISF", cat: "isf", kind: "gpu", cost: 2, desc: "cargá un .fs de ISF o elegí un ejemplo; usa guías como imágenes", params: [] },
  pixelsort: { name: "Pixel sorting", cat: "glitch", kind: "gpu", cost: 3, desc: "ordena píxeles por tramos, animable", params: [
    R("ang", "Dirección", 0, 360, 90, 1, "deg", { hint: "0° horizontal · 90° vertical" }), S("rev", "Invertir orden"),
    C("key", "Ordenar por", [["luma", "Luz"], ["hue", "Tono"], ["sat", "Saturación"], ["r", "Rojo"], ["g", "Verde"], ["b", "Azul"]], "luma"),
    C("span", "Qué tramos", [["thr", "Umbral"], ["edge", "Bordes"], ["rand", "Aleatorios"], ["all", "Línea entera"]], "thr"),
    R("lo", "Desde", 0, 1, 0.25, 0.01, null, { when: "span=thr" }), R("hi", "Hasta", 0, 1, 0.8, 0.01, null, { when: "span=thr" }),
    R("edge", "Sensibilidad", 0.02, 0.6, 0.15, 0.01, null, { when: "span=edge" }), R("len", "Largo máximo", 0.02, 1, 0.5), R("rand", "Variación del largo", 0, 1, 0.3),
    H("Guía"), G("g", "Guía (opcional)", { hint: "la guía decide los tramos y el orden; los píxeles son los de la imagen" }),
    C("gUse", "Usar la guía para", [["both", "Tramos y orden"], ["cuts", "Solo tramos"], ["key", "Solo orden"], ["pixels", "Ordenar sus píxeles"]], "both", { when: "g" }),
    H("Animación"), C("anim", "Movimiento", [["none", "Quieto"], ["breath", "Respirar (umbral)"], ["spin", "Girar"], ["melt", "Derretir"], ["drift", "Deriva"], ["grow", "Ir ordenando"]], "none"),
    R("aspeed", "Velocidad", 0.02, 3, 0.4, 0.01, "hz", { when: "anim!none" }), R("aamt", "Amplitud", 0, 1, 0.4, 0.01, null, { when: "anim!none" }),
    H("Rendimiento"), C("res", "Detalle", [["1", "Completo"], ["0.5", "Medio"], ["0.33", "Rápido"]], "1"),
    C("eng", "Dónde ordenar", [["auto", "Auto"], ["gpu", "GPU"], ["cpu", "CPU"]], "auto", { hint: "Auto usa lo que midió este equipo (Ajustes → Medir); sin medición, la GPU. Si la GPU no puede, usa la CPU sola" })] },

  fieldsort: { name: "Sorting por contornos", cat: "glitch", kind: "gpu", cost: 2, desc: "estira los píxeles siguiendo los contornos, el movimiento o una guía", params: [
    C("field", "Seguir", [["edge", "Los contornos"], ["cross", "Cruzando los contornos"], ["flow", "El movimiento"], ["guide", "La forma de la guía"]], "edge"), G("g", "Guía", { when: "field=guide" }),
    C("pick", "Quedarse con", [["max", "Lo claro"], ["min", "Lo oscuro"], ["mean", "El promedio"], ["sort", "Ordenado"]], "sort"), R("len", "Largo", 0.01, 0.4, 0.1), R("smooth", "Suavidad del trazo", 0, 1, 0.5),
    R("lo", "Desde", 0, 1, 0.15), R("hi", "Hasta", 0, 1, 0.95)] },
  displace: { name: "Desplazar por guía", cat: "glitch", kind: "gpu", cost: 0.5, desc: "corre los píxeles según una guía", params: [
    G("g", "Guía"), R("amt", "Cantidad", -1, 1, 0.3, 0.01, "pm"), R("ang", "Ángulo", 0, 360, 0, 1, "deg"),
    C("mode", "Modo", [["shift", "Desplazar"], ["wave", "Ondas"], ["smear", "Arrastre"], ["glass", "Vidrio (relieve)"], ["flow", "Con el movimiento"]], "shift", { hint: "Vidrio refracta según la pendiente de la guía" }), R("freq", "Frecuencia", 1, 40, 8, 0.5, "x", { when: "mode=wave" })] },

  echo: { name: "Eco", cat: "time", kind: "multi", cost: 1, time: true, desc: "estela de cuadros anteriores (video, cámara, foto animada)", params: [
    R("decay", "Persistencia", 0, 0.98, 0.8), C("mode", "Mezcla", [["mix", "Mezcla"], ["max", "Luces"], ["min", "Sombras"], ["diff", "Diferencia"]], "mix"),
    R("zoom", "Zoom por paso", -0.03, 0.03, 0.004, 0.001, "pm3", { hint: "un paso = 1/30 de segundo: el eco dura lo mismo a 24, 30 o 60 cuadros por segundo" }), R("rot", "Giro por paso", -2, 2, 0, 0.05, "deg"),
    R("dx", "Corrimiento X", -0.02, 0.02, 0, 0.001, "pm3"), R("dy", "Corrimiento Y", -0.02, 0.02, 0, 0.001, "pm3"), R("hue", "Corrimiento de tono", -30, 30, 0, 0.5, "deg")] },

  clones: { name: "Clones", cat: "time", kind: "ml", cost: 5, time: true, video: true, desc: "copias del sujeto con desfase de tiempo (solo video)", params: [
    C("target", "Qué clonar", [["person", "Personas"], ["largest", "El objeto más grande"], ["all", "Todo lo detectado"], ["pick", "Elegidos en el editor"]], "person"),
    R("conf", "Confianza mínima", 0.1, 0.8, 0.35, 0.01, "pct"), C("res", "Detalle de la detección", [["320", "Rápido"], ["480", "Normal"], ["640", "Fino"]], "480"),
    R("n", "Copias", 1, 10, 5, 1, "int"), R("delay", "Desfase", 1, 20, 8, 1, "f30"), R("opac", "Opacidad", 0.1, 1, 0.75),
    R("tintAmt", "Color", 0, 1, 0), C("pal", "Colores de las copias", [["none", "Sin color"], ["inks", "Tintas riso"], ["amber", "Ámbar"], ["rainbow", "Arcoíris"]], "inks"),
    C("ink1", "Tinta 1", INKS, "blue", { when: "pal=inks" }), C("ink2", "Tinta 2", INKS, "pink", { when: "pal=inks" }),
    R("dx", "Corrimiento X", -0.15, 0.15, 0, 0.005, "pct"), R("dy", "Corrimiento Y", -0.15, 0.15, 0, 0.005, "pct"),
    C("cblend", "Mezcla de copias", [["normal", "Normal"], ["multiply", "Multiplicar"], ["screen", "Trama"], ["difference", "Diferencia"]], "normal"),
    S("fade", "Desvanecer", true), S("behind", "Original adelante", true)] },

  slitscan: { name: "Slit-scan", cat: "time", kind: "multi", cost: 1.5, time: true, desc: "cada franja de la imagen muestra otro momento (video, cámara)", params: [
    C("mode", "Modo", [["map", "Barrido"], ["slit", "Rendija"]], "map", { hint: "Rendija: una sola línea del video, desplegada en el tiempo" }),
    C("axis", "Eje", [["v", "Vertical"], ["h", "Horizontal"], ["diag", "Diagonal"], ["radial", "Radial"]], "v"),
    R("dur", "Duración", 0.1, 6, 1.2, 0.05, "sec"), R("bands", "Franjas", 0, 48, 0, 1, "bands"), C("shape", "Forma", [["lin", "Pareja"], ["soft", "Suave"], ["pp", "Ida y vuelta"], ["waves", "Ondas"], ["steps", "Azar por franja"]], "lin"), R("curve", "Curva", 0.25, 4, 1, 0.05, "x"), S("inv", "Invertir"),
    R("pos", "Posición de la rendija", 0, 1, 0.5, 0.01, "pct", { when: "mode=slit" })] },
  tdisp: { name: "Tiempo por guía", cat: "time", kind: "multi", cost: 1.5, time: true, desc: "cada zona muestra otro momento según una guía, la luz o ruido", params: [
    C("by", "Atrasar según", [["guide", "La guía"], ["dark", "Lo oscuro"], ["light", "Lo claro"], ["noise", "Ruido"]], "dark"),
    G("g", "Guía", { when: "by=guide", hint: "con Profundidad, lo lejano llega más tarde" }),
    R("dur", "Atraso máximo", 0.1, 6, 1.2, 0.05, "sec"), R("bands", "Franjas", 0, 48, 0, 1, "bands"), C("shape", "Forma", [["lin", "Pareja"], ["soft", "Suave"], ["pp", "Ida y vuelta"], ["waves", "Ondas"], ["steps", "Azar por franja"]], "lin"), R("curve", "Curva", 0.25, 4, 1, 0.05, "x"), S("inv", "Invertir")] },
  onlymove: { name: "Solo lo que se mueve", cat: "time", kind: "multi", cost: 2, time: true, desc: "deja ver solo lo que se mueve y acumula su recorrido", params: [
    C("view", "Mostrar", [["accum", "Acumulado"], ["mask", "Máscara"], ["now", "Solo ahora"]], "accum"),
    C("bg", "Fondo", [["black", "Negro"], ["white", "Blanco"], ["video", "Video"], ["still", "Quieto (fondo limpio)"]], "black"),
    C("col", "Color de la máscara", HUDCOLS, "cream", { when: "view=mask" }),
    H("Detección"), C("ref", "Comparar con", [["ago", "Hace un momento"], ["bg", "Fondo aprendido"], ["first", "Primer cuadro"]], "ago"),
    R("cmp", "Cuánto antes", 0.05, 2, 0.15, 0.01, "sec", { when: "ref!first" }), S("hole", "No contar el fondo que queda al descubierto", true, { when: "ref=ago" }),
    R("thr", "Umbral", 0.02, 0.5, 0.1), R("soft", "Suavidad", 0, 0.5, 0.1), R("clean", "Limpieza", 0, 3, 1, 0.1, "x"), R("grow", "Agrandar", 0, 6, 0, 0.1, "x"),
    H("Memoria"), R("fade", "Memoria", 0.1, 10, 1, 0.05, "sec", { when: "inf!true" }), S("inf", "Memoria infinita"),
    C("mix", "Al superponerse", [["normal", "Lo último"], ["light", "Lo más claro"], ["dark", "Lo más oscuro"]], "normal")] },
  mblur: { name: "Desenfoque de movimiento", cat: "time", kind: "multi", cost: 1.2, time: true, desc: "cada cosa se estira por donde se mueve, como un obturador lento", params: [
    R("amt", "Obturador", 0, 6, 1.5, 0.05, "x"), R("max", "Largo máximo", 0.02, 0.5, 0.2, 0.01)] },
  datamosh: { name: "Datamosh", cat: "time", kind: "multi", cost: 1.2, time: true, desc: "la imagen vieja se arrastra con el movimiento nuevo, por bloques", params: [
    R("amt", "Arrastre", 0, 3, 1, 0.01, "x"), R("block", "Bloque", 2, 48, 14, 1, "px"), R("hold", "Cuánto aguanta", 0.1, 20, 4, 0.1, "sec"), R("reset", "Imagen limpia cada", 0, 15, 0, 0.5, "secN")] },
  particles: { name: "Partículas", cat: "time", kind: "multi", cost: 2, time: true, desc: "nacen de lo que se mueve, de las luces o de una guía, y las lleva el movimiento", params: [
    C("src", "Nacen de", [["move", "Lo que se mueve"], ["bright", "Las luces"], ["edges", "Los bordes"], ["guide", "Una guía"], ["all", "Todos lados"]], "move"), G("g", "Guía", { when: "src=guide" }),
    C("count", "Cantidad", [["4k", "4 mil"], ["16k", "16 mil"], ["65k", "65 mil"]], "16k"), R("life", "Vida", 0.2, 8, 1.8, 0.1, "sec"), R("size", "Tamaño", 1, 24, 4, 0.5, "px"), C("shape", "Forma", [["dot", "Punto"], ["sq", "Cuadrado"], ["ring", "Aro"], ["star", "Destello"]], "dot"),
    H("Movimiento"), R("carry", "Las lleva la imagen", 0, 3, 1, 0.05, "x"), R("turb", "Turbulencia", 0, 1, 0.25), R("scale", "Tamaño del remolino", 0, 1, 0.4), R("force", "Viento", 0, 1, 0.1), R("ang", "Hacia", 0, 360, 270, 1, "deg", { hint: "270° es hacia arriba" }),
    H("Color"), C("col", "Color", [["img", "De la imagen"], ["age", "Según la edad"], ...LIGHTCOLS], "img"), R("bright", "Brillo", 0.2, 3, 1.2, 0.05, "x"), C("bg", "Fondo", [["img", "La imagen"], ["dim", "Imagen oscura"], ["black", "Negro"]], "img"), C("pblend", "Se suman como", [["add", "Luz"], ["over", "Pintura"]], "add"), R("trail", "Estela", 0, 0.98, 0, 0.01)] },
  trails: { name: "Estelas", cat: "time", kind: "multi", cost: 1.5, time: true, desc: "larga exposición, estelas de luz o de movimiento", params: [
    C("mode", "Tipo", [["move", "De movimiento"], ["long", "Larga exposición"], ["light", "Estelas de luz"], ["max", "Lo claro"], ["min", "Lo oscuro"]], "long"),
    R("dur", "Duración", 0.1, 8, 1.5, 0.05, "sec", { when: "inf!true" }), S("inf", "Infinita (todo lo visto)"),
    R("thr", "Umbral de luz", 0.3, 1, 0.7, 0.01, null, { when: "mode=light" }), R("gain", "Brillo", 0.5, 3, 1, 0.01, "x"), R("hue", "Color según la edad", -180, 180, 0, 1, "deg", { hint: "grados de tono por segundo: lo más viejo queda de otro color" }), R("amt", "Cantidad", 0, 1, 1)] },
  depthfx: { name: "Efectos de profundidad", cat: "depth", kind: "multi", cost: 1, desc: "niebla, foco, curvas de nivel, mapa, recorte, relieve o escáner sobre una guía de Profundidad", params: [
    G("g", "Guía de profundidad", { hint: "agregá arriba una guía Profundidad y elegila acá" }),
    C("fx", "Efecto", [["fog", "Niebla"], ["focus", "Foco"], ["lines", "Curvas de nivel"], ["map", "Mapa de color"], ["cut", "Recorte"], ["relief", "Relieve"], ["scan", "Escáner"]], "fog"),
    R("amt", "Intensidad", 0, 1, 0.85), R("focus", "Distancia", 0, 1, 0.5, 0.01, "pct", { when: "fx=fog|focus|cut|scan" }), R("range", "Rango", 0, 1, 0.5),
    R("lines", "Líneas", 2, 64, 16, 1, "int", { when: "fx=lines" }), R("speed", "Velocidad", 0, 2, 0, 0.01, "hz", { when: "fx=lines|relief|scan" }),
    C("pal", "Paleta", [["inferno", "Inferno"], ["turbo", "Turbo"], ["viridis", "Viridis"], ["magma", "Magma"], ["plasma", "Plasma"], ["gray", "Grises"]], "inferno", { when: "fx=lines|map|scan" }),
    C("col", "Color", HUDCOLS, "cream", { when: "fx=fog|cut" })] },
  lightfx: { name: "Luz extrema", cat: "depth", kind: "multi", cost: 1.2, desc: "cuartos de luz de color, riso sobre fondo plano o volumen brillante, con profundidad y personas", params: [
    G("g", "Guía de profundidad", { hint: "da el volumen y los planos; agregá arriba una guía Profundidad" }),
    G("g2", "Guía de personas u objetos", { hint: "opcional: recorta al sujeto con la IA. Sin ella se recorta por distancia (Corte)" }),
    C("style", "Estilo", [["rooms", "Cuartos de color"], ["riso", "Riso"], ["chrome", "Inflado brillante"]], "rooms"),
    R("amt", "Intensidad", 0, 1, 1), R("hue", "Tono", 0, 360, 0, 1, "deg", { hue: true }), R("spread", "Variedad de color", 0, 1, 0.6),
    R("planes", "Planos", 1, 8, 3, 1, "int", { when: "style=rooms" }), S("sil", "Personas en silueta", true, { when: "style=rooms" }),
    R("relief", "Volumen", 0, 1, 0.5), R("shine", "Brillo", 0, 1, 0.7, 0.01, null, { when: "style=chrome" }),
    R("thr", "Corte por distancia", 0, 0.95, 0.4, 0.01, "pct", { when: "style!rooms", hint: "lo que está más cerca que esto es el sujeto (si no hay guía de personas)" }),
    C("bg", "Fondo", [["yellow", "Amarillo", "#ffe81a"], ["pink", "Rosa", "#e07ac2"], ["blue", "Azul", "#1d6ff0"], ["cream", "Crema", "#f2ecdc"], ["green", "Verde", "#17d98a"], ["black", "Negro", "#0c0c10"]], "yellow", { when: "style!rooms" }),
    R("glow", "Halo", 0, 1, 0.6, 0.01, null, { when: "style=chrome" }),
    R("grain", "Grano", 0, 1, 0.4), R("speed", "Girar colores", 0, 2, 0, 0.01, "hz")] },
  blobs: { name: "Manchas", cat: "over", kind: "overlay", cost: 2, desc: "detecta y sigue manchas: movimiento, luz, color, bordes o una guía", params: [
    C("src", "Qué detectar", [["motion", "Movimiento"], ["bright", "Luces"], ["dark", "Sombras"], ["range", "Rango de luz"], ["color", "Color"], ["sat", "Saturación"], ["edges", "Bordes"], ["guide", "Guía"], ["objs", "Personas y objetos (IA)"]], "motion"),
    G("g", "Guía", { when: "src=guide|objs", hint: "para seguir personas u objetos, elegí una guía Personas y objetos" }),
    R("thr", "Umbral", 0.02, 0.98, 0.4, 0.01, null, { when: "src!range" }),
    R("lo", "Desde", 0, 1, 0.35, 0.01, null, { when: "src=range" }), R("hi", "Hasta", 0, 1, 0.65, 0.01, null, { when: "src=range" }),
    R("hue", "Tono", 0, 360, 30, 1, "deg", { when: "src=color", hue: true }), R("htol", "Tolerancia", 5, 90, 25, 1, "deg", { when: "src=color" }),
    R("smin", "Saturación mín.", 0, 1, 0.3, 0.01, null, { when: "src=color" }),
    R("memory", "Memoria del movimiento", 0, 0.95, 0.5, 0.01, null, { when: "src=motion" }), S("inv", "Invertir selección"),
    H("Limpieza y seguimiento"), R("res", "Detalle", 60, 320, 160, 20, "px"), R("blur", "Desenfoque previo", 0, 4, 1, 0.5),
    R("clean", "Limpiar ruido", 0, 3, 1, 1, "int"), R("grow", "Unir", 0, 5, 1, 1, "int"),
    R("min", "Tamaño mín.", 0.0005, 0.05, 0.002, 0.0005, "pct2"), R("maxa", "Tamaño máx.", 0.02, 1, 0.5), R("max", "Cantidad", 1, 40, 10, 1, "int"),
    R("jump", "Salto máx.", 0.02, 0.4, 0.12), R("persist", "Persistencia", 0, 20, 3, 1, "f30"), R("smooth", "Suavizado", 0, 0.9, 0.3),
    H("Forma y color"), C("style", "Forma", [["corners", "Esquinas"], ["rect", "Recuadro"], ["circle", "Círculo"], ["contour", "Contorno"], ["cross", "Mira"], ["none", "Sin forma"]], "corners"),
    C("view", "Ver máscara", [["none", "No"], ["cells", "Celdas"], ["soft", "Suave"], ["only", "Solo la máscara (para usar de guía)"]], "none"),
    C("colMode", "Color", [["single", "Un color"], ["ids", "Uno por mancha"]], "single"), C("col", "Color", HUDCOLS, "amber", { when: "colMode=single" }),
    R("lw", "Grosor", 0.5, 4, 1, 0.1, "x"),
    H("Relleno"), C("fill", "Relleno", [["none", "Ninguno"], ["invert", "Invertir"], ["pixel", "Pixelar"], ["tint", "Teñir"], ["blur", "Desenfocar"], ["glitch", "Glitch"], ["zoom", "Lupa"], ["spot", "Foco"], ["dither", "Tramar"], ["mirror", "Espejo"], ["edges", "Contornos"]], "none"),
    C("fshape", "Forma del relleno", [["box", "Caja"], ["mask", "Mancha"]], "box", { when: "fill!none" }), R("famt", "Intensidad", 0, 1, 0.5, 0.01, null, { when: "fill!none" }),
    H("Uniones y estelas"), C("links", "Uniones", [["none", "Ninguna"], ["chain", "Cadena"], ["near", "Vecinos"], ["all", "Red"], ["plexus", "Plexus"], ["center", "Al centro"]], "chain"),
    R("linkDist", "Distancia", 0.05, 1, 0.35, 0.01, null, { when: "links=all|plexus" }), R("trail", "Estela", 0, 60, 0, 1, "f30"),
    H("Etiquetas"), C("labels", "Etiquetas", [["none", "No"], ["id", "Número"], ["coords", "Número y posición"], ["full", "Todo"]], "coords"),
    X("ltext", "Prefijo"), R("lsize", "Tamaño", 0.6, 2.5, 1, 0.05, "x"), S("panel", "Panel de datos")] },

  hud: { name: "Archivo", cat: "over", kind: "overlay", cost: 0.3, desc: "fecha, coordenadas, código de tiempo, marcas", params: [
    S("date", "Fecha y hora", true), S("gps", "Coordenadas", true), S("tc", "Código de tiempo", true), S("corners", "Marcas", true),
    X("txt", "Texto propio"), C("pos", "Posición", [["bl", "Abajo izq."], ["br", "Abajo der."], ["tl", "Arriba izq."], ["tr", "Arriba der."]], "bl"),
    C("col", "Color", HUDCOLS, "amber"), R("size", "Tamaño", 0.6, 2, 1, 0.05, "x")] },

  xform: { name: "Transformar", cat: "move", kind: "gpu", cost: 0.4, desc: "escala, giro, corrimiento, mosaico y caleidoscopio; con la entrada “Cuadro anterior” hace feedback", params: [
    R("zoom", "Escala", 0.25, 4, 1, 0.005, "x"), R("rot", "Giro", -180, 180, 0, 0.1, "deg1"), R("x", "Corrimiento X", -0.5, 0.5, 0, 0.001, "pm3"), R("y", "Corrimiento Y", -0.5, 0.5, 0, 0.001, "pm3"),
    R("sides", "Caleidoscopio", 0, 16, 0, 1, "sides"), C("edge", "Fuera del borde", [["pass", "Ver lo de abajo"], ["mirror", "Espejo"], ["tile", "Mosaico"], ["black", "Negro"]], "pass"),
    R("hue", "Corrimiento de tono", -30, 30, 0, 0.5, "deg")] },
  // grupo: encabezado de un conjunto de capas (ver groups.js). No aparece en el catálogo; se arma desde el editor
  group: { name: "Grupo", cat: "", kind: "gpu", cost: 0.1, desc: "varias capas juntas: se apagan, se mezclan y se enmascaran como una sola", params: [
    H("Controles del grupo"), R("m1", "Control 1", 0, 1, 0.5, 0.01, null, { hint: "no hace nada solo: en una capa del grupo, tocá ∿ en cualquier control → Valor → Control 1" }), R("m2", "Control 2", 0, 1, 0.5), R("m3", "Control 3", 0, 1, 0.5)] },

  // ---------- guías ----------
  g_depth: { name: "Profundidad", cat: "guide", kind: "ml", cost: 6, guide: true, desc: "mapa de distancia (IA): cerca = blanco", params: [
    C("model", "Modelo", [["fast", "Rápido"], ["precise", "Preciso"]], "precise"),
    C("mres", "Resolución", [["196", "196"], ["266", "266"], ["364", "364"], ["518", "518"]], "266", { when: "model=precise" }),
    R("lo", "Lejos desde", 0, 1, 0, 0.01, "pct"), R("hi", "Cerca hasta", 0, 1, 1, 0.01, "pct"), R("gamma", "Curva", 0.3, 3, 1, 0.01, "x"),
    S("inv", "Invertir (lejos = blanco)"), R("smooth", "Suavizado", 0, 1, 0.2), R("temporal", "Suavizado en el tiempo", 0, 0.9, 0.4, 0.01, null, { video: true }),
    R("every", "Calcular cada", 0, 12, 0, 1, "frA", { video: true, hint: "entre cálculo y cálculo, el mapa se mueve con la imagen. Auto lo elige según lo que tarde este equipo" }),
    S("track", "Seguir el movimiento", true, { video: true }), R("edge", "Ajustar a los bordes", 0, 1, 0.5, 0.01, null, { hint: "lleva el mapa, que es chico, a los contornos de la imagen" }),
    S("cache", "Guardar los mapas", true, { hint: "cada cuadro se calcula una sola vez: podés mover la capa o cambiar otros efectos sin esperar a la IA" })] },
  g_motion: { name: "Movimiento", cat: "guide", kind: "multi", cost: 0.5, guide: true, time: true, desc: "lo que cambia entre cuadros", params: [
    R("gain", "Sensibilidad", 0.5, 10, 4, 0.1, "x"), R("memory", "Memoria", 0, 0.98, 0.6), R("blur", "Suavizado", 0, 1, 0.3)] },
  g_flow: { name: "Dirección del movimiento", cat: "guide", kind: "multi", cost: 1, guide: true, time: true, desc: "cuánto y hacia dónde se mueve cada zona", params: [
    C("mode", "Mapa", [["speed", "Velocidad"], ["axis", "Hacia un lado"], ["dir", "Ángulo"], ["color", "Color (para ver)"]], "speed"), R("gain", "Sensibilidad", 2, 150, 40, 1, "x0"), R("ang", "Hacia", 0, 360, 0, 1, "deg", { when: "mode=axis", hint: "claro: se mueve hacia ahí · gris: quieto · oscuro: hacia el otro lado" })] },
  g_light: { name: "Luz sobre el volumen", cat: "guide", kind: "gpu", cost: 0.4, guide: true, desc: "ilumina las superficies según la profundidad; usala como máscara de un Revelado para cambiar la luz", params: [
    G("g", "Guía de profundidad", { hint: "agregá arriba una guía Profundidad y elegila acá" }), R("ang", "Viene desde", 0, 360, 225, 1, "deg"), R("elev", "Altura", 0, 90, 30, 1, "deg"), R("relief", "Volumen", 0, 2, 0.8, 0.01, "x"), R("rad", "Suavidad", 0, 1, 0.3), R("shine", "Brillo", 0, 1, 0)] },
  g_seg: { name: "Personas y objetos", cat: "guide", kind: "ml", cost: 5, guide: true, desc: "máscara de segmentación (IA)", params: [
    C("target", "Qué", [["person", "Personas"], ["all", "Todo lo detectado"], ["largest", "El más grande"], ["pick", "Elegido a mano"]], "person"),
    R("conf", "Confianza mín.", 0.1, 0.9, 0.35, 0.01, null, { when: "target!pick" }),
    C("which", "Cuál", [["0", "Todos"], ["1", "1°"], ["2", "2°"], ["3", "3°"], ["4", "4°"]], "0", { when: "target=person|all" }), C("order", "Ordenados por", [["seen", "Aparición"], ["size", "Tamaño"], ["x", "Izquierda a derecha"]], "seen", { when: "target=person|all&which!0" }),
    C("tone", "Mapa", [["sil", "Silueta"], ["id", "Un tono por objeto"]], "sil", { when: "target=person|all", hint: "con un tono por objeto, un control por mapa toma un valor distinto en cada persona" }),
    C("res", "Detalle", [["auto", "Auto"], ["320", "Rápido"], ["480", "Normal"], ["640", "Fino"]], "auto", { when: "target!pick" }),
    R("every", "Calcular cada", 0, 12, 0, 1, "frA", { video: true, when: "target!pick", hint: "entre cálculo y cálculo, la máscara se mueve con la imagen. Auto lo elige según lo que tarde este equipo" }),
    S("track", "Seguir el movimiento", true, { video: true, when: "target!pick" }), R("edge", "Ajustar a los bordes", 0, 1, 0.6, 0.01, null, { when: "target!pick" }), R("soft", "Borde suave", 0, 1, 0.3), R("grow", "Agrandar", -1, 1, 0, 0.01, "pm"),
    S("cache", "Guardar los mapas", true, { when: "target!pick", hint: "cada cuadro se calcula una sola vez: podés mover la capa o cambiar otros efectos sin esperar a la IA" })] },
  g_key: { name: "Luz o color", cat: "guide", kind: "gpu", cost: 0.3, guide: true, desc: "selecciona por luz, tono o saturación", params: [
    C("mode", "Por", [["luma", "Luz"], ["hue", "Tono"], ["sat", "Saturación"]], "luma"),
    R("lo", "Desde", 0, 1, 0.5, 0.01, null, { when: "mode!hue" }), R("hi", "Hasta", 0, 1, 1, 0.01, null, { when: "mode!hue" }),
    R("hue", "Tono", 0, 360, 30, 1, "deg", { when: "mode=hue", hue: true }), R("htol", "Tolerancia", 5, 120, 30, 1, "deg", { when: "mode=hue" }),
    R("soft", "Suavidad", 0, 0.5, 0.1)] },
  g_edges: { name: "Bordes", cat: "guide", kind: "gpu", cost: 0.3, guide: true, desc: "contornos de la imagen", params: [
    R("gain", "Intensidad", 0.5, 8, 2.5, 0.1, "x"), R("blur", "Grosor", 0, 1, 0.2)] },
  g_grad: { name: "Degradado", cat: "guide", kind: "gpu", cost: 0.2, guide: true, desc: "lineal o radial (para tilt-shift y viñetas selectivas)", params: [
    C("type", "Tipo", [["linear", "Lineal"], ["radial", "Radial"], ["band", "Franja"]], "linear"),
    R("ang", "Ángulo", 0, 360, 90, 1, "deg", { when: "type!radial" }), R("x", "Centro X", 0, 1, 0.5, 0.01, "pct"), R("y", "Centro Y", 0, 1, 0.5, 0.01, "pct"),
    R("size", "Tamaño", 0.02, 1, 0.3), R("soft", "Suavidad", 0.01, 1, 0.3), R("noise", "Ruido", 0, 1, 0), R("nspeed", "Velocidad del ruido", 0, 3, 0, 0.05, "hz", { when: "noise>0" })] },
};

export const isGuideType = t => !!(DEFS[t] && DEFS[t].guide);

// ---------- capas ----------
export function paramDefaults(type) { const p = {}; for (const d of DEFS[type].params) if (d.k) p[d.k] = d.def; return p; }
// parámetros de una capa: los del tipo y, en un shader ISF, los de su cabecera
export const paramsOf = L => L.type === "isf" ? isfParams(L.p.code) : DEFS[L.type].params;
function fillIsf(L) { if (L.type !== "isf") return L; if (typeof L.p.code !== "string") L.p.code = ISF_EXAMPLES[0].code; const d = isfDefaults(L.p.code); for (const k in d) if (L.p[k] === undefined) L.p[k] = d[k]; return L; }
export const isfInfo = L => parseISF(L.p.code);
export function newLayer(type, over = {}) {
  const L = { id: uid(), type, on: true, name: "", op: 1, blend: "normal", out: isGuideType(type) ? "guide" : "img",
    mask: { src: "none", lo: 0, hi: 1, soft: 0.1, inv: false }, anim: {}, p: paramDefaults(type) };
  // de dónde lee la capa: "prev" (lo que viene de arriba), "orig" (la imagen sin capas), "fb" (cuadro anterior) o el id de otra capa
  L.inp = over.inp || (type === "g_depth" || type === "g_seg" ? "orig" : "prev");
  if (over.p) Object.assign(L.p, over.p);
  for (const k of ["on", "name", "op", "blend", "out"]) if (over[k] !== undefined) L[k] = over[k];
  if (over.mask) Object.assign(L.mask, over.mask);
  if (over.anim) L.anim = deep(over.anim);
  return fillIsf(L);
}
export function cloneLayer(L) { const c = deep(L); c.id = uid(); c.name = layerName(L) + " (copia)"; return c; }
export const layerName = L => L.name || (L.type === "isf" && parseISF(L.p.code).ok ? isfName(L) : DEFS[L.type].name);
const isfName = L => { const e = ISF_EXAMPLES.find(x => x.code === L.p.code); return e ? e.name : parseISF(L.p.code).name || "Shader ISF"; };
// completa una capa guardada con lo que falte (parámetros nuevos) y descarta tipos desconocidos
export function normalizeLayer(L) {
  if (!L || !DEFS[L.type]) return null;
  const n = newLayer(L.type); Object.assign(n.p, L.p || {}); if (L.p && (L.type === "g_depth" || L.type === "g_seg") && L.p.edge === undefined) { n.p.edge = 0; if (L.type === "g_depth" && L.p.every === 1) n.p.every = 0; } /* antes de 3.2 no se ajustaban los bordes; el 1 era el valor de fábrica */ for (const k of ["id", "on", "name", "op", "blend", "out"]) if (L[k] !== undefined) n[k] = L[k];
  Object.assign(n.mask, L.mask || {}); n.anim = L.anim || {}; n.inp = L.inp || "prev"; if (L.grp) n.grp = L.grp; /* lo guardado antes de 3.1 sigue leyendo como antes */ return fillIsf(n);
}
// ¿se cumple la condición "when" de un parámetro?
export function whenOk(when, p) {
  if (!when) return true;
  return when.split("&").every(c => {
    const m = c.match(/^(\w+)([=!>])(.+)$/); if (!m) return !!p[c];
    const v = p[m[1]];
    if (m[2] === "=") return m[3].split("|").includes(String(v));
    if (m[2] === "!") return String(v) !== m[3];
    return +v > +m[3];
  });
}

// ---------- looks (pilas de capas) ----------
const L = (type, p = {}, extra = {}) => newLayer(type, { p, ...extra });
const EX = name => ISF_EXAMPLES.find(e => e.name === name).code;
export const LOOKS = [
  ["Natural+", () => [L("grade", { con: 0.12, sat: 0.08, sh: 0.25, hi: -0.25, vib: 0.15 }), L("sharpen", { amt: 0.45 }), L("grain", { amt: 0.12, size: 1.2 }), L("vignette", { amt: 0.12 })]],
  ["Tibio", () => [L("grade", { temp: 0.3, con: -0.05, sat: -0.08, fade: 0.18, split: 0.3 }), L("halation", { amt: 0.5 }), L("glow", { mode: "mist", amt: 0.3, rad: 0.45 }), L("vignette", { amt: 0.25 }), L("grain", { amt: 0.32, size: 1.6 })]],
  ["Tibio corrido", () => [L("grade", { temp: 0.28, sat: -0.1, fade: 0.2, split: 0.25 }), L("halation", { amt: 0.45 }), L("riso", { mode: "rgb", off: 5, ang: 20 }), L("vignette", { amt: 0.2 }), L("grain", { amt: 0.3, size: 1.6 })]],
  ["Archivo", () => [L("grade", { con: 0.15, sat: -0.3, temp: -0.12, fade: 0.22, split: 0.35 }), L("sharpen", { amt: 0.35 }), L("riso", { mode: "rgb", off: 2.5, ang: 0 }), L("vignette", { amt: 0.18 }), L("grain", { amt: 0.25, size: 1.3 }), L("hud", {})]],
  ["Archivo riso", () => [L("grade", { con: 0.2, exp: 0.05 }), L("riso", { mode: "duo", off: 6, ang: 35, ink1: "blue", ink2: "orange" }), L("grain", { amt: 0.28, size: 1.8 }), L("hud", { col: "black" })]],
  ["Vigilancia", () => [L("grade", { con: 0.12, sat: -0.65, temp: -0.2, fade: 0.15, split: 0.25 }), L("riso", { mode: "rgb", off: 2, ang: 0 }), L("vignette", { amt: 0.25 }), L("grain", { amt: 0.3, size: 1.4 }),
    L("blobs", { src: "motion", thr: 0.35, memory: 0.6, links: "chain", labels: "coords", panel: true }), L("hud", {})]],
  ["Red de luces", () => [L("grade", { con: 0.2, sat: -0.35, fade: 0.1 }), L("halation", { amt: 0.5 }), L("glow", { amt: 0.35 }), L("grain", { amt: 0.25 }),
    L("blobs", { src: "bright", thr: 0.82, blur: 1.5, clean: 0, max: 24, style: "circle", links: "plexus", linkDist: 0.45, fill: "spot", famt: 0.35, labels: "id", col: "cream" })]],
  ["Mosaico", () => [L("grade", { con: 0.15, sat: -0.2 }), L("riso", { mode: "rgb", off: 3, ang: 0 }), L("grain", { amt: 0.2, size: 1.3 }),
    L("blobs", { src: "motion", thr: 0.3, memory: 0.75, res: 120, grow: 2, style: "contour", view: "cells", colMode: "ids", fill: "pixel", fshape: "mask", famt: 0.4, links: "none", labels: "none" })]],
  ["Rastreo color", () => [L("grade", { con: 0.1, sat: -0.7, fade: 0.15 }), L("vignette", { amt: 0.2 }), L("grain", { amt: 0.3, size: 1.5 }),
    L("blobs", { src: "color", hue: 20, htol: 30, smin: 0.35, max: 8, style: "contour", fill: "tint", fshape: "mask", famt: 0.6, colMode: "ids", links: "near", trail: 25, labels: "full" })]],
  ["Cronos", () => [L("clones", { n: 5, delay: 9, opac: 0.75, tintAmt: 0, pal: "none" }), L("grade", { bw: true, con: 0.35, fade: 0.1, sh: -0.1 }), L("glow", { mode: "mist", amt: 0.25 }), L("vignette", { amt: 0.4 }), L("grain", { amt: 0.5, size: 1.9 }),
    L("hud", { date: false, gps: false, corners: false, pos: "br", col: "cream" })]],
  ["Cronos riso", () => [L("clones", { n: 5, delay: 8, opac: 0.85, tintAmt: 0.75, pal: "inks", cblend: "multiply" }), L("grade", { con: 0.15, sat: -0.2, fade: 0.15 }), L("riso", { mode: "rgb", off: 4, ang: 200 }), L("vignette", { amt: 0.2 }), L("grain", { amt: 0.35, size: 1.7 })]],
  ["Slit-scan", () => [L("slitscan", { dur: 1.2 }), L("grade", { con: 0.12, sat: 0.05 }), L("grain", { amt: 0.15, size: 1.3 })]],
  ["Tiempo profundo", () => { const d = L("g_depth", {}); return [d, L("tdisp", { by: "guide", g: d.id, dur: 1.5 }), L("grade", { con: 0.1, fade: 0.08 }), L("halation", { amt: 0.17 }), L("grain", { amt: 0.2, size: 1.5 })]; }],
  ["Solo lo que se mueve", () => [L("onlymove", { fade: 1.2 }), L("grade", { con: 0.2 }), L("grain", { amt: 0.25, size: 1.5 })]],
  ["Larga exposición", () => [L("trails", { mode: "long", dur: 1.5 }), L("grade", { con: 0.12 }), L("grain", { amt: 0.15, size: 1.3 })]],
  ["Estelas de luz", () => [L("grade", { con: 0.2, exp: -0.2 }), L("trails", { mode: "light", dur: 3, gain: 1.2 }), L("halation", { amt: 0.38 }), L("glow", { mode: "mist", amt: 0.18 }), L("grain", { amt: 0.2, size: 1.4 })]],
  ["Derretido", () => [L("grade", { con: 0.15 }), L("pixelsort", { ang: 90, anim: "melt", aspeed: 0.3, aamt: 0.5 }), L("grain", { amt: 0.15, size: 1.2 })]],
  ["Cuartos de luz", () => { const d = L("g_depth", { smooth: 0.4 }), g = L("g_seg", { soft: 0.2 }); return [d, g, L("lightfx", { g: d.id, g2: g.id, style: "rooms", planes: 3, spread: 0.65, hue: 150, grain: 0.15 }), L("halation", { amt: 0.12 })]; }],
  ["Flor riso", () => { const d = L("g_depth", { smooth: 0.3 }); return [d, L("lightfx", { g: d.id, style: "riso", thr: 0.45, bg: "yellow", spread: 0.8, grain: 0.5 })]; }],
  ["Inflado brillante", () => { const d = L("g_depth", { smooth: 0.6 }); return [d, L("lightfx", { g: d.id, style: "chrome", thr: 0.42, bg: "pink", relief: 0.7, shine: 0.75, glow: 0.7, grain: 0.35 })]; }],
  ["Curvas de nivel", () => { const d = L("g_depth", {}); return [d, L("depthfx", { g: d.id, fx: "lines", lines: 18, speed: 0.25, pal: "turbo", amt: 0.6 }), L("grain", { amt: 0.15 })]; }],
  ["Riso ámbar", () => [L("grade", { con: 0.25 }), L("riso", { mode: "duo", off: 5, ang: 60, ink1: "black", ink2: "amber", half: true, hsize: 6 }), L("grain", { amt: 0.2, size: 1.4 })]],
  ["Niebla de color", () => { const d = L("g_depth", {}); return [d, L("isf", { code: EX("Niebla de profundidad"), g: d.id }), L("grain", { amt: 0.18 })]; }],
  ["Foto 3D", () => { const d = L("g_depth", {}); return [d, L("isf", { code: EX("Parallax 3D"), g: d.id })]; }],
  ["Silueta brillante", () => { const m = L("g_seg", {}); return [m, L("isf", { code: EX("Contorno de silueta"), g: m.id }), L("grade", { con: 0.12 })]; }],
  ["Sorting de profundidad", () => { const d = L("g_depth", { lo: 0.15, hi: 0.85, gamma: 1.2 }); return [d, L("pixelsort", { ang: 90, span: "thr", lo: 0, hi: 0.45, g: d.id, gUse: "both", anim: "breath", aspeed: 0.25, aamt: 0.3 }), L("grade", { con: 0.18, sat: -0.15, fade: 0.1 }), L("grain", { amt: 0.25 })]; }],
  ["Glitch fantasma", () => { const g = L("glitch", { amt: 0.8, block: 0.05, shift: 0.6, speed: 6 }, { out: "guide", name: "Glitch invisible" }); return [g, L("pixelsort", { ang: 0, span: "thr", lo: 0.45, hi: 1, len: 0.35, g: g.id, gUse: "cuts", anim: "drift", aspeed: 0.3 }), L("grade", { con: 0.2, sat: -0.3, temp: -0.1 }), L("dispersion", { amt: 0.25 }), L("grain", { amt: 0.3 })]; }],
  ["Óptica vintage", () => [L("grade", { temp: 0.15, con: -0.08, fade: 0.25, sat: -0.1 }), L("dispersion", { amt: 0.35, center: 0.35 }), L("flare", { amt: 0.7, ghosts: 5, streak: 0.3 }), L("halation", { amt: 0.55 }), L("glow", { mode: "mist", amt: 0.35 }), L("vignette", { amt: 0.35, round: 0.9 }), L("grain", { amt: 0.35, size: 1.8, chroma: 0.25 })]],
  ["Tramado por distancia", () => { const d = L("g_depth", { smooth: 0.1 }), m = L("g_seg", { soft: 0.1 }); return [d, m, L("grade", { con: 0.25 }), L("dither", { mode: "b8", ink1: "blue", ink2: "cream", px: 4 }, { mask: { src: m.id, lo: 0, hi: 0.5, soft: 0.05 }, anim: { px: { src: "map", id: d.id, lo: 8, hi: 3, g: 1 } } }), L("dither", { mode: "b8", px: 2, ink1: "black", ink2: "orange" }, { mask: { src: m.id, lo: 0.5, hi: 1, soft: 0.05 } })]; }],
  ["Túnel", () => { const m = L("g_seg", { soft: 0.3 }); return [m, L("xform", { zoom: 1.035, rot: 0.6, hue: 3, edge: "mirror" }, { inp: "fb", op: 0.94, mask: { src: m.id, lo: 0, hi: 0.5, soft: 0.15 } }), L("grade", { con: 0.1 }), L("grain", { amt: 0.15 })]; }],
  ["Datamosh", () => { const m = L("g_seg", { soft: 0.2 }); return [m, L("datamosh", { amt: 1, block: 14, hold: 5 }, { mask: { src: m.id, lo: 0, hi: 0.5, soft: 0.15 } }), L("grade", { con: 0.12 })]; }],
  ["Cada uno a su tiempo", () => { const m = L("g_seg", { tone: "id", soft: 0.1 }); return [m, L("tdisp", { by: "guide", g: m.id, dur: 1.6, inv: true }), L("grade", { con: 0.1 }), L("grain", { amt: 0.15 })]; }],
  ["Obturador lento", () => [L("mblur", { amt: 3 }), L("grade", { con: 0.1, fade: 0.08 }), L("grain", { amt: 0.2, size: 1.4 })]],
  ["Luz nueva", () => { const d = L("g_depth", { smooth: 0.15 }), l = L("g_light", { g: d.id, ang: 200, elev: 25, relief: 1 }); return [d, l, L("grade", { exp: -0.9, temp: -0.5, con: 0.1 }), L("grade", { exp: 1.3, temp: 0.6 }, { mask: { src: l.id, lo: 0.55, hi: 1, soft: 0.2 } }), L("grain", { amt: 0.15 })]; }],
  ["Polvo de luz", () => [L("particles", { src: "move", count: "16k", life: 2.2, size: 3.5, turb: 0.35, bg: "dim", trail: 0.6 }), L("glow", { amt: 0.35 }), L("grain", { amt: 0.12 })]],
  ["Riso 3 tintas", () => [L("grade", { con: 0.15, vib: 0.3 }), L("risosep", { n: 3, ink1: "blue", ink2: "pink", ink3: "yellow", off: 5, screen: "grain" })]],
  ["Atkinson", () => [L("grade", { con: 0.2 }), L("dither", { mode: "atk", px: 3, colmode: "ink", ink1: "black", ink2: "cream" })]],
  ["Terminal", () => [L("grade", { con: 0.3 }), L("dither", { mode: "ascii", px: 7, colmode: "orig" }), L("glow", { amt: 0.4, thr: 0.35 })]],
  ["Pintura", () => [L("fieldsort", { field: "edge", pick: "sort", len: 0.09, smooth: 0.7 }), L("grade", { con: 0.12, vib: 0.2 })]],
  ["Vigilancia IA", () => { const m = L("g_seg", { target: "all" }); return [m, L("grade", { con: 0.15, sat: -0.7, fade: 0.1 }), L("blobs", { src: "objs", g: m.id, style: "corners", labels: "full", links: "near", trail: 30, fill: "dither", fshape: "mask", famt: 0.4, colMode: "ids" }), L("grain", { amt: 0.25 })]; }],
  ["Tilt-shift", () => { const gr = L("g_grad", { type: "band", ang: 0, size: 0.16, soft: 0.35 }); return [L("grade", { sat: 0.25, con: 0.15 }), gr, L("blur", { rad: 0.45 }, { mask: { src: gr.id, lo: 0, hi: 1, soft: 0.2, inv: true } }), L("vignette", { amt: 0.15 })]; }],
];
export function lookStack(name) { const l = LOOKS.find(x => x[0] === name); return l ? l[1]() : []; }

// ---------- migración de los looks de la versión anterior (una capa por tipo, orden fijo) ----------
export function migrateV1Look(old) {
  if (!old || typeof old !== "object") return [];
  const out = [];
  if (old.clones && old.clones.on) { const c = old.clones; out.push(L("clones", { target: c.target, n: c.n, delay: c.delay, opac: c.opac, tintAmt: c.tint, pal: c.pal, dx: c.dx, dy: c.dy, cblend: c.blend, fade: c.fade, behind: c.behind })); }
  if (old.blobs && old.blobs.on) { const b = { ...old.blobs }; delete b.on; if (typeof b.labels === "boolean") b.labels = b.labels ? "coords" : "none"; if (b.invert) { b.fill = "invert"; } delete b.invert; out.push(L("blobs", b)); }
  if (old.grade && old.grade.on) { const g = { ...old.grade }; delete g.on; out.push(L("grade", g)); }
  if (old.riso && old.riso.on) { const r = { ...old.riso }; delete r.on; out.push(L("riso", r)); }
  if (old.film && old.film.on) { const f = old.film;
    if (f.sharp > 0) out.push(L("sharpen", { amt: f.sharp }));
    if (f.hal > 0) out.push(L("halation", { amt: f.hal * 1.1 }));
    if (f.bloom > 0) out.push(L("glow", { mode: "mist", amt: f.bloom * 0.9 }));
    if (f.vig > 0) out.push(L("vignette", { amt: f.vig }));
    if (f.grain > 0) out.push(L("grain", { amt: f.grain, size: f.gsize })); }
  if (old.hud && old.hud.on) { const h = { ...old.hud }; delete h.on; out.push(L("hud", h)); }
  // efectos de tiempo y profundidad de la versión anterior (sin sus máscaras propias)
  let dep = null; const depth = () => dep || (out.unshift(dep = L("g_depth", {})), dep);
  if (old.motion && old.motion.on) { const m = { ...old.motion }; delete m.on; out.unshift(L("onlymove", m)); }
  if (old.slit && old.slit.on) out.unshift(L("slitscan", { mode: old.slit.mode, axis: old.slit.axis, inv: old.slit.inv, dur: old.slit.dur, bands: old.slit.bands, pos: old.slit.pos }));
  if (old.tdisp && old.tdisp.on) { const e = old.tdisp, near = e.by === "near", byGuide = e.by === "far" || near;
    const t = L("tdisp", { by: byGuide ? "guide" : e.by === "light" ? "light" : e.by === "noise" ? "noise" : "dark", inv: near, dur: e.dur, bands: e.bands }); if (byGuide) t.p.g = depth().id; out.splice(dep ? 1 : 0, 0, t); }
  if (old.trails && old.trails.on) { const r = old.trails; out.push(L("trails", { mode: r.mode, dur: r.dur, inf: r.inf, thr: r.thr, gain: r.gain, amt: r.amt })); }
  if (old.depth && old.depth.on) { const D = { ...old.depth }; delete D.on; delete D.res; const g = depth(); out.push(L("depthfx", { ...D, g: g.id })); }
  if (old.sort && old.sort.on) out.push(L("pixelsort", { ang: old.sort.dir === "right" || old.sort.dir === "left" ? 0 : 90, rev: old.sort.dir === "up" || old.sort.dir === "left" }));
  return out;
}
