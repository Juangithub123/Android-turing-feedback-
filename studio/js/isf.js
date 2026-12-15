// Shaders ISF (Interactive Shader Format: https://isf.video). Un .fs de ISF es GLSL con una cabecera JSON que describe
// los parámetros, las imágenes de entrada y las pasadas (con buffers que pueden durar de un cuadro al siguiente).
// Este módulo lee la cabecera, arma los parámetros del editor y traduce el GLSL de ISF (GLSL 1.x de escritorio) al
// GLSL ES 3.00 de WebGL2. No importa catalog.js (catalog.js lo importa a él).
//
// Orientación: ISF tiene el origen abajo a la izquierda y el resto de la app guarda la fila 0 arriba. render.js le pasa
// al shader las imágenes invertidas y vuelve a invertir el resultado, así el código de ISF corre tal cual.
//
// Imágenes: "inputImage" es la imagen que llega a la capa. Las otras dos primeras imágenes de la cabecera se eligen
// en el editor entre las guías (profundidad, segmentación, movimiento…): usan los parámetros g y g2 de la capa.

const cache = new Map();
const MAX_SRC = 64e3;

function stripComments(s) { return s.replace(/\/\/[^\n]*/g, ""); }
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }

// { ok, err, name, desc, inputs, passes, body, uses: { time, persist }, images: [{NAME, slot}] }
export function parseISF(code) {
  code = String(code || "");
  const hit = cache.get(code); if (hit) return hit;
  const r = parse(code); if (cache.size > 40) cache.clear(); cache.set(code, r); return r;
}
function parse(code) {
  if (code.length > MAX_SRC) return { ok: false, err: "el shader es demasiado largo (" + Math.round(code.length / 1000) + " KB)" };
  const m = code.match(/\/\*\s*(\{[\s\S]*?\})\s*\*\//);
  if (!m) return { ok: false, err: "no tiene la cabecera JSON de ISF (/*{ … }*/ al principio)" };
  let head;
  try { head = JSON.parse(m[1].replace(/,\s*([\]}])/g, "$1")); } catch (e) { return { ok: false, err: "la cabecera JSON tiene un error: " + e.message }; }
  const inputs = Array.isArray(head.INPUTS) ? head.INPUTS.filter(i => i && typeof i.NAME === "string" && /^[A-Za-z_]\w*$/.test(i.NAME)) : [];
  const passes = Array.isArray(head.PASSES) && head.PASSES.length ? head.PASSES.map(p => ({ ...p })) : [{}];
  if (passes.length > 8) return { ok: false, err: "más de 8 pasadas" };
  for (const p of passes) if (p.TARGET && !/^[A-Za-z_]\w*$/.test(p.TARGET)) return { ok: false, err: "nombre de pasada inválido: " + p.TARGET };
  const body = code.slice(0, m.index) + m[0].replace(/[^\n]/g, "") + code.slice(m.index + m[0].length); // la cabecera queda como líneas vacías: los errores dicen la línea del archivo
  if (/^\s*varying\b/m.test(stripComments(body))) return { ok: false, err: "usa un vertex shader propio (varying): por ahora solo se aceptan shaders de fragmentos solos" };
  const plain = stripComments(body);
  const images = []; let slot = 0;
  for (const i of inputs) if (i.TYPE === "image" && i.NAME !== "inputImage") images.push({ NAME: i.NAME, LABEL: i.LABEL, slot: slot < 2 ? ["g", "g2"][slot++] : null });
  const uses = { time: /\b(TIME|TIMEDELTA|FRAMEINDEX|DATE)\b/.test(plain), persist: passes.some(p => p.PERSISTENT), input: /\binputImage\b/.test(plain) };
  return { ok: true, name: head.NAME || "", desc: String(head.DESCRIPTION || ""), credit: String(head.CREDIT || ""), inputs, passes, body, uses, images, id: hashStr(code) };
}

// ---------- parámetros para el editor ----------
const num = (v, d) => typeof v === "number" && isFinite(v) ? v : d;
const lab = i => String(i.LABEL || i.NAME).slice(0, 40);
const toHex = a => "#" + [0, 1, 2].map(k => Math.round(Math.min(1, Math.max(0, num(a && a[k], 1))) * 255).toString(16).padStart(2, "0")).join("");
// devuelve definiciones con el mismo formato que catalog.js (t: r rango, c opciones, s interruptor, k color, g guía)
export function isfParams(code) {
  const s = parseISF(code); if (!s.ok) return [];
  if (s.params) return s.params;
  const out = [];
  for (const i of s.inputs) {
    const k = "i_" + i.NAME;
    switch (i.TYPE) {
      case "float": { const mn = num(i.MIN, 0), mx = num(i.MAX, 1), lo = Math.min(mn, mx), hi = Math.max(mn, mx) > lo ? Math.max(mn, mx) : lo + 1;
        out.push({ k, l: lab(i), t: "r", min: lo, max: hi, def: Math.min(hi, Math.max(lo, num(i.DEFAULT, (lo + hi) / 2))), step: (hi - lo) / 200, f: null, isf: i }); break; }
      case "long": {
        if (Array.isArray(i.VALUES) && i.VALUES.length) { const opts = i.VALUES.map((v, n) => [String(v), String((i.LABELS && i.LABELS[n]) ?? v)]);
          out.push({ k, l: lab(i), t: "c", opts, def: String(num(i.DEFAULT, i.VALUES[0])), isf: i }); }
        else { const mn = Math.round(num(i.MIN, 0)), mx = Math.round(num(i.MAX, 10)); out.push({ k, l: lab(i), t: "r", min: mn, max: Math.max(mn + 1, mx), def: Math.round(num(i.DEFAULT, mn)), step: 1, f: "int", isf: i }); }
        break; }
      case "bool": case "event": out.push({ k, l: lab(i), t: "s", def: !!i.DEFAULT && i.TYPE === "bool", isf: i }); break;
      case "color": out.push({ k, l: lab(i), t: "k", def: toHex(i.DEFAULT || [1, 1, 1, 1]), isf: i }); break;
      case "point2D": { const norm = !Array.isArray(i.MIN) || !Array.isArray(i.MAX); const d = Array.isArray(i.DEFAULT) ? i.DEFAULT : [0.5, 0.5];
        const mn = norm ? [0, 0] : i.MIN, mx = norm ? [1, 1] : i.MAX;
        // sin MIN/MAX, ISF da el punto en píxeles: el editor lo muestra en fracción de la imagen (y de arriba hacia abajo)
        const dx = norm ? (d[0] > 1 ? 0.5 : num(d[0], 0.5)) : num(d[0], 0), dy = norm ? (d[1] > 1 ? 0.5 : 1 - num(d[1], 0.5)) : num(d[1], 0);
        out.push({ k: k + "_x", l: lab(i) + " · X", t: "r", min: mn[0], max: mx[0], def: dx, step: (mx[0] - mn[0]) / 200, f: null, isf: i, pt: { norm, axis: 0 } });
        out.push({ k: k + "_y", l: lab(i) + " · Y", t: "r", min: mn[1], max: mx[1], def: dy, step: (mx[1] - mn[1]) / 200, f: null, isf: i, pt: { norm, axis: 1 }, hint: norm ? "" : "como en ISF: 0 abajo, 1 arriba" }); break; }
    }
  }
  for (const im of s.images) if (im.slot) out.push({ k: im.slot, l: "Imagen «" + lab(im) + "»", t: "g", def: "", hint: "elegí una guía (profundidad, personas y objetos, movimiento…); sin guía recibe la imagen de la capa" });
  s.params = out; return out;
}
export function isfDefaults(code) { const p = {}; for (const d of isfParams(code)) p[d.k] = d.def; return p; }

// ---------- GLSL ----------
export function isfSource(s) {
  const U = [];
  for (const i of s.inputs) {
    const n = i.NAME;
    if (i.TYPE === "image") U.push("uniform sampler2D " + n + ";");
    else if (i.TYPE === "float") U.push("uniform float " + n + ";");
    else if (i.TYPE === "long") U.push("uniform float _l_" + n + ";\n#define " + n + " int(_l_" + n + ")");
    else if (i.TYPE === "bool" || i.TYPE === "event") U.push("uniform bool " + n + ";");
    else if (i.TYPE === "color") U.push("uniform vec4 " + n + ";");
    else if (i.TYPE === "point2D") U.push("uniform vec2 " + n + ";");
    else if (i.TYPE === "audio" || i.TYPE === "audioFFT") U.push("uniform sampler2D " + n + ";");
  }
  if (!s.inputs.some(i => i.NAME === "inputImage") && s.uses.input) U.push("uniform sampler2D inputImage;");
  for (const p of s.passes) if (p.TARGET && !s.inputs.some(i => i.NAME === p.TARGET)) U.push("uniform sampler2D " + p.TARGET + ";");
  const body = s.body.replace(/^\s*#version[^\n]*$/gm, "").replace(/\bgl_FragColor\b/g, "isf_FragColor").replace(/\bgl_FragData\s*\[\s*0\s*\]/g, "isf_FragColor")
    .replace(/\btexture2DRect\b/g, "texture").replace(/\btexture2D\b/g, "texture").replace(/\btexture2DLod\b/g, "textureLod");
  return `#version 300 es
precision highp float; precision highp int;
uniform vec2 RENDERSIZE; uniform float TIME, TIMEDELTA, _isf_pass, _isf_frame; uniform vec4 DATE;
#define PASSINDEX int(_isf_pass)
#define FRAMEINDEX int(_isf_frame)
out vec4 isf_FragColor;
#define isf_FragNormCoord (gl_FragCoord.xy/RENDERSIZE)
#define vv_FragNormCoord isf_FragNormCoord
#define IMG_NORM_PIXEL(i,c) texture(i,c)
#define IMG_PIXEL(i,c) texture(i,(c)/vec2(textureSize(i,0)))
#define IMG_THIS_PIXEL(i) texture(i,isf_FragNormCoord)
#define IMG_THIS_NORM_PIXEL(i) texture(i,isf_FragNormCoord)
#define IMG_SIZE(i) vec2(textureSize(i,0))
${U.join("\n")}
#line 1
${body}`;
}

// valores de los uniforms de un cuadro (p: parámetros de la capa ya animados)
export function isfUniforms(s, p, W, H) {
  const u = {};
  for (const i of s.inputs) {
    const k = "i_" + i.NAME;
    if (i.TYPE === "float") u[i.NAME] = +p[k] || 0;
    else if (i.TYPE === "long") u["_l_" + i.NAME] = +p[k] || 0;
    else if (i.TYPE === "bool" || i.TYPE === "event") u[i.NAME] = p[k] ? 1 : 0;
    else if (i.TYPE === "color") { const h = String(p[k] || "#ffffff"), n = parseInt(h.slice(1, 7), 16) || 0; u[i.NAME] = [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255, 1]; }
    else if (i.TYPE === "point2D") { const x = +p[k + "_x"] || 0, y = +p[k + "_y"] || 0, norm = !Array.isArray(i.MIN) || !Array.isArray(i.MAX);
      u[i.NAME] = norm ? [x * W, (1 - y) * H] : [x, y]; } // sin MIN/MAX, ISF usa píxeles con el origen abajo
  }
  return u;
}

// tamaño de una pasada: "$WIDTH/2", "max($HEIGHT*0.25, 8.0)", "$blurSize"… sin eval
export function passSize(expr, W, H, vars, def) {
  if (expr == null || expr === "") return def;
  if (typeof expr === "number") return Math.max(1, Math.min(8192, Math.round(expr)));
  const src = String(expr).replace(/\$WIDTH/g, String(W)).replace(/\$HEIGHT/g, String(H)).replace(/\$(\w+)/g, (_, n) => String(+vars[n] || 0));
  let i = 0; const peek = () => src[i], sp = () => { while (src[i] === " ") i++; };
  const F = { floor: Math.floor, ceil: Math.ceil, round: Math.round, abs: Math.abs, sqrt: Math.sqrt, max: Math.max, min: Math.min, pow: Math.pow };
  function prim() { sp(); if (peek() === "(") { i++; const v = add(); sp(); i++; return v; } if (peek() === "-") { i++; return -prim(); }
    const m = src.slice(i).match(/^(\d+\.?\d*|\.\d+)/); if (m) { i += m[0].length; return +m[0]; }
    const f = src.slice(i).match(/^([a-z]+)\s*\(/); if (f && F[f[1]]) { i += f[0].length; const a = [add()]; sp(); while (peek() === ",") { i++; a.push(add()); sp(); } i++; return F[f[1]](...a); }
    throw new Error("expresión"); }
  function mul() { let v = prim(); for (;;) { sp(); const c = peek(); if (c === "*") { i++; v *= prim(); } else if (c === "/") { i++; v /= prim(); } else return v; } }
  function add() { let v = mul(); for (;;) { sp(); const c = peek(); if (c === "+") { i++; v += mul(); } else if (c === "-") { i++; v -= mul(); } else return v; } }
  try { const v = add(); return isFinite(v) ? Math.max(1, Math.min(8192, Math.round(v))) : def; } catch { return def; }
}
