// Ejemplos de shaders ISF pensados para combinar con las guías de la app (profundidad: cerca = blanco; personas y
// objetos: máscara blanca). Son ISF estándar: funcionan en otros programas que lean ISF, donde las imágenes extra
// (profundidad o máscara) hay que conectarlas a mano.
const H = o => "/*" + JSON.stringify({ ISFVSN: "2", CREDIT: "Turing Studio", ...o }, null, 1) + "*/\n";
const IMG = { NAME: "inputImage", TYPE: "image" };
const DEPTH = { NAME: "depthImage", TYPE: "image", LABEL: "Profundidad" };
const MASK = { NAME: "maskImage", TYPE: "image", LABEL: "Máscara" };
const F = (NAME, LABEL, DEFAULT, MIN = 0, MAX = 1) => ({ NAME, TYPE: "float", LABEL, DEFAULT, MIN, MAX });

export const ISF_EXAMPLES = [
{ name: "Niebla de profundidad", guide: "depth", code: H({ DESCRIPTION: "Lo lejano se pierde en un color: niebla, humo de color o luz de fondo", CATEGORIES: ["Profundidad"],
  INPUTS: [IMG, DEPTH, { NAME: "fogColor", TYPE: "color", LABEL: "Color", DEFAULT: [0.95, 0.55, 0.75, 1] }, F("start", "Empieza en", 0.3), F("density", "Densidad", 0.85),
    F("glow", "Brillo en los bordes", 0.25), { NAME: "invert", TYPE: "bool", LABEL: "Invertir profundidad", DEFAULT: false }] }) + `
void main(){
  vec4 c = IMG_THIS_PIXEL(inputImage);
  float d = IMG_THIS_PIXEL(depthImage).r; if (invert) d = 1.0 - d;
  float f = smoothstep(start, 1.0, 1.0 - d) * density;
  vec3 col = mix(c.rgb, fogColor.rgb, f);
  float e = length(vec2(dFdx(d), dFdy(d))) * 40.0;
  col += fogColor.rgb * smoothstep(0.1, 1.0, e) * glow;
  gl_FragColor = vec4(col, 1.0);
}` },

{ name: "Foco por profundidad", guide: "depth", code: H({ DESCRIPTION: "Desenfoque de lente que sigue la profundidad, con brillos redondos", CATEGORIES: ["Profundidad", "Blur"],
  INPUTS: [IMG, DEPTH, F("focus", "Distancia de foco", 0.75), F("range", "Zona nítida", 0.12, 0, 0.6), F("amount", "Desenfoque", 0.6), F("highlights", "Brillos redondos", 0.5)] }) + `
void main(){
  vec2 uv = isf_FragNormCoord;
  float d = IMG_NORM_PIXEL(depthImage, uv).r;
  float coc = clamp((abs(d - focus) - range) / (1.0 - range + 1e-4), 0.0, 1.0) * amount;
  float r = coc * 0.03;
  vec2 asp = vec2(RENDERSIZE.y / RENDERSIZE.x, 1.0);
  vec3 acc = vec3(0.0); float w = 0.0;
  for (int i = 0; i < 48; i++) {
    float a = float(i) * 2.39996, rr = sqrt((float(i) + 0.5) / 48.0) * r;
    vec3 s = IMG_NORM_PIXEL(inputImage, uv + vec2(cos(a), sin(a)) * rr * asp).rgb;
    float bw = 1.0 + 6.0 * pow(max(max(s.r, s.g), s.b), 5.0) * highlights;
    acc += s * bw; w += bw;
  }
  gl_FragColor = vec4(acc / w, 1.0);
}` },

{ name: "Parallax 3D", guide: "depth", code: H({ DESCRIPTION: "Mueve la cámara un poco usando la profundidad: la foto parece 3D", CATEGORIES: ["Profundidad"],
  INPUTS: [IMG, DEPTH, F("amount", "Movimiento", 0.5), F("speed", "Velocidad", 0.3, 0, 2), F("focus", "Plano quieto", 0.5),
    { NAME: "path", TYPE: "long", LABEL: "Recorrido", VALUES: [0, 1, 2], LABELS: ["Círculo", "Lado a lado", "Arriba y abajo"], DEFAULT: 0 }] }) + `
void main(){
  vec2 uv = isf_FragNormCoord;
  float t = TIME * speed * 6.28318;
  vec2 dir = path == 0 ? vec2(cos(t), sin(t)) : path == 1 ? vec2(sin(t), 0.0) : vec2(0.0, sin(t));
  vec2 off = dir * amount * 0.035 * vec2(RENDERSIZE.y / RENDERSIZE.x, 1.0);
  vec2 p = uv;
  for (int i = 0; i < 6; i++) { float d = IMG_NORM_PIXEL(depthImage, p).r; p = uv - off * (d - focus); }
  gl_FragColor = IMG_NORM_PIXEL(inputImage, clamp(p, 0.0, 1.0));
}` },

{ name: "Curvas de nivel", guide: "depth", code: H({ DESCRIPTION: "Líneas de nivel de la profundidad, como un mapa topográfico que avanza", CATEGORIES: ["Profundidad", "Stylize"],
  INPUTS: [IMG, DEPTH, F("lines", "Cantidad de líneas", 28, 4, 90), F("thick", "Grosor", 0.4), F("speed", "Avance", 0.15, -1, 1),
    { NAME: "lineColor", TYPE: "color", LABEL: "Color de línea", DEFAULT: [0.2, 1, 0.75, 1] }, F("under", "Imagen debajo", 0.35), F("heat", "Color por distancia", 0.5)] }) + `
vec3 ramp(float x){ return clamp(vec3(1.5 - abs(4.0*x - 3.0), 1.5 - abs(4.0*x - 2.0), 1.5 - abs(4.0*x - 1.0)), 0.0, 1.0); }
void main(){
  vec2 uv = isf_FragNormCoord;
  float d = IMG_NORM_PIXEL(depthImage, uv).r;
  float v = d * lines - TIME * speed * 2.0;
  float f = fract(v), w = fwidth(v) * (0.6 + thick * 3.0);
  float l = 1.0 - smoothstep(0.0, w, min(f, 1.0 - f));
  vec3 base = mix(IMG_NORM_PIXEL(inputImage, uv).rgb, ramp(d) * 0.6, heat) * under;
  gl_FragColor = vec4(mix(base, lineColor.rgb * mix(1.0, 0.4 + d, heat), l), 1.0);
}` },

{ name: "Contorno de silueta", guide: "seg", code: H({ DESCRIPTION: "Borde brillante alrededor de las personas u objetos de la máscara", CATEGORIES: ["Segmentación", "Glow"],
  INPUTS: [IMG, MASK, { NAME: "lineColor", TYPE: "color", LABEL: "Color", DEFAULT: [1, 0.85, 0.2, 1] }, F("width", "Grosor", 0.4), F("glow", "Halo", 0.6),
    F("speed", "Latido", 0.5, 0, 3), F("darken", "Oscurecer el fondo", 0.4)] }) + `
void main(){
  vec2 uv = isf_FragNormCoord, asp = vec2(RENDERSIZE.y / RENDERSIZE.x, 1.0);
  vec4 c = IMG_NORM_PIXEL(inputImage, uv);
  float m = IMG_NORM_PIXEL(maskImage, uv).r, w = 0.002 + width * 0.012, mx = 0.0, mn = 1.0, halo = 0.0;
  for (int i = 0; i < 16; i++) { float a = float(i) * 0.3927; float v = IMG_NORM_PIXEL(maskImage, uv + vec2(cos(a), sin(a)) * w * asp).r; mx = max(mx, v); mn = min(mn, v); }
  for (int i = 0; i < 12; i++) { float a = float(i) * 0.5236 + 0.2; halo += IMG_NORM_PIXEL(maskImage, uv + vec2(cos(a), sin(a)) * w * 4.0 * asp).r; }
  halo = halo / 12.0 * (1.0 - m);
  float p = 0.75 + 0.25 * sin(TIME * speed * 6.28318);
  vec3 col = mix(c.rgb, c.rgb * (0.25 + 0.75 * m), darken);
  col += lineColor.rgb * (smoothstep(0.25, 0.75, mx - mn) + halo * glow) * p;
  gl_FragColor = vec4(col, 1.0);
}` },

{ name: "Estela del sujeto", guide: "seg", code: H({ DESCRIPTION: "Solo lo que marca la máscara deja una estela que se desvanece, gira y cambia de color", CATEGORIES: ["Segmentación", "Feedback"],
  INPUTS: [IMG, MASK, F("decay", "Duración", 0.92, 0.5, 0.995), F("zoom", "Zoom de la estela", 0.008, -0.03, 0.03), F("spin", "Giro", 0, -0.05, 0.05),
    F("hue", "Cambio de color", 0.02, 0, 0.1), F("mixBg", "Fondo", 1)],
  PASSES: [{ TARGET: "trail", PERSISTENT: true }, {}] }) + `
vec3 hshift(vec3 c, float h){ const vec3 k = vec3(0.57735); float a = h * 6.28318; return c * cos(a) + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - cos(a)); }
void main(){
  vec2 uv = isf_FragNormCoord;
  vec4 img = IMG_NORM_PIXEL(inputImage, uv);
  float m = IMG_NORM_PIXEL(maskImage, uv).r;
  if (PASSINDEX == 0) {
    vec2 q = uv - 0.5; float cs = cos(spin), sn = sin(spin);
    q = mat2(cs, -sn, sn, cs) * q * (1.0 - zoom) + 0.5;
    vec4 prev = IMG_NORM_PIXEL(trail, q);
    vec3 pc = clamp(hshift(prev.rgb, hue), 0.0, 1.0) * decay;
    float pa = prev.a * decay;
    gl_FragColor = vec4(mix(pc, img.rgb, m), max(pa, m));
  } else {
    vec4 t = IMG_NORM_PIXEL(trail, uv);
    vec3 bg = img.rgb * mixBg;
    vec3 col = mix(bg, t.rgb, clamp(t.a, 0.0, 1.0));
    gl_FragColor = vec4(mix(col, img.rgb, m), 1.0);
  }
}` },

{ name: "Glitch por máscara", guide: "seg", code: H({ DESCRIPTION: "Desfase RGB y cortes de bloques solo en el fondo, solo en el sujeto o en todo", CATEGORIES: ["Segmentación", "Glitch"],
  INPUTS: [IMG, MASK, F("amount", "Cantidad", 0.5), F("blocks", "Bandas", 24, 4, 80), F("speed", "Velocidad", 8, 0, 30),
    { NAME: "where", TYPE: "long", LABEL: "Dónde", VALUES: [0, 1, 2], LABELS: ["Fondo", "Sujeto", "Todo"], DEFAULT: 0 }] }) + `
float rnd(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main(){
  vec2 uv = isf_FragNormCoord;
  float t = floor(TIME * speed), row = floor(uv.y * blocks);
  float on = step(0.55, rnd(vec2(row + 1.7, t)));
  float sh = (rnd(vec2(row, t)) - 0.5) * amount * 0.12 * on;
  float m = IMG_NORM_PIXEL(maskImage, uv).r;
  float sel = where == 0 ? 1.0 - m : where == 1 ? m : 1.0;
  sh *= sel;
  vec3 c = vec3(IMG_NORM_PIXEL(inputImage, uv + vec2(sh, 0.0)).r, IMG_NORM_PIXEL(inputImage, uv + vec2(sh * 0.3, 0.0)).g, IMG_NORM_PIXEL(inputImage, uv - vec2(sh, 0.0)).b);
  gl_FragColor = vec4(c, 1.0);
}` },

{ name: "Caleidoscopio", guide: "", code: H({ DESCRIPTION: "Espejos alrededor de un centro", CATEGORIES: ["Stylize"],
  INPUTS: [IMG, F("segments", "Espejos", 6, 2, 16), F("angle", "Giro", 0, 0, 1), F("spin", "Giro continuo", 0.05, -0.5, 0.5), F("zoomK", "Zoom", 1, 0.3, 3),
    { NAME: "center", TYPE: "point2D", LABEL: "Centro", DEFAULT: [0.5, 0.5], MIN: [0, 0], MAX: [1, 1] }] }) + `
void main(){
  vec2 asp = vec2(RENDERSIZE.x / RENDERSIZE.y, 1.0);
  vec2 p = (isf_FragNormCoord - center) * asp;
  float r = length(p) / zoomK, a = atan(p.y, p.x) + (angle + TIME * spin) * 6.28318;
  float seg = 6.28318 / floor(segments);
  a = mod(a, seg); a = abs(a - seg * 0.5);
  vec2 q = vec2(cos(a), sin(a)) * r / asp + center;
  gl_FragColor = IMG_NORM_PIXEL(inputImage, 1.0 - abs(1.0 - mod(q, 2.0)));
}` },
];
