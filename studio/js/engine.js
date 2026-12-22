// Motor WebGL2: texturas reutilizables, programas compilados bajo demanda, pasadas de pantalla completa,
// subida de imágenes y lectura de píxeles. No sabe nada de capas: eso lo arma render.js.
import { VS, fxSource, variantSource, fusedSource, pointSource } from "./shaders.js";
import { Emitter } from "./util.js";
import { budgets } from "./device.js";

export class Engine extends Emitter {
  constructor() {
    super();
    this.canvas = document.createElement("canvas");
    this.canvas.width = this.canvas.height = 2;
    this.canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); this.lost = true; this.emit("lost"); });
    this.canvas.addEventListener("webglcontextrestored", () => { this.init(); this.emit("restored"); });
    this.init();
  }
  init() {
    const gl = this.canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: true, powerPreference: "high-performance" });
    if (!gl) throw new Error("Este navegador no tiene WebGL2.");
    this.gl = gl; this.lost = false;
    this.f32RT = !!gl.getExtension("EXT_color_buffer_float"); // texturas de 32 bits por canal como destino (pixel sorting en la GPU)
    this.floatRT = this.f32RT || !!gl.getExtension("EXT_color_buffer_half_float");
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    this.renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    this.progs = new Map(); this.free = new Map(); this.live = new Set(); this.clock = 0;
    this.custom ||= new Map(); // programas con código propio (shaders ISF): nombre → código
    this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    this.vs = this._shader(gl.VERTEX_SHADER, VS);
    const e = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, e); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 255]));
    this.empty = { t: e, w: 1, h: 1 };
    const ea = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, ea); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, 1, 1, 1);
    this.emptyArr = { t: ea, w: 1, h: 1 };
  }
  _shader(type, src) {
    const gl = this.gl, s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { const log = gl.getShaderInfoLog(s); gl.deleteShader(s); throw new Error(log); }
    return s;
  }
  prog(name) {
    let p = this.progs.get(name); if (p) return p;
    const gl = this.gl, fs = this._shader(gl.FRAGMENT_SHADER, this.custom.get(name) || fxSource(name)), pr = gl.createProgram();
    gl.attachShader(pr, this.vs); gl.attachShader(pr, fs); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    // todas las texturas que lee el programa: las que no se pasan se atan a una textura vacía, así nunca queda
    // atada una textura vieja que podría ser el destino de la pasada (WebGL lo rechaza: "feedback loop")
    const samplers = [], n = gl.getProgramParameter(pr, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const u = gl.getActiveUniform(pr, i); if (u.type === gl.SAMPLER_2D || u.type === gl.SAMPLER_2D_ARRAY) samplers.push([u.name, u.type === gl.SAMPLER_2D_ARRAY]); }
    p = { pr, loc: new Map(), name, samplers }; this.progs.set(name, p); return p;
  }
  // registra un programa con código propio y lo compila ya (los errores de compilación se lanzan acá)
  define(name, src) { if (!this.custom.has(name)) this.custom.set(name, src); try { this.prog(name); } catch (e) { this.custom.delete(name); throw e; } }
  // variantes con controles por mapa ("efecto~clave,clave") y capas unidas ("fus:efecto,efecto"): se arman al pedirlas
  ensure(name) {
    if (this.progs.has(name)) return true; if (this.bad && this.bad.has(name)) return false;
    try { if (!this.custom.has(name)) { const [t, k] = name.split("~"); this.custom.set(name, name.startsWith("fus:") ? fusedSource(name.slice(4).split(",")) : variantSource(t, k.split(","))); } this.prog(name); return true; }
    catch (e) { console.warn("No se pudo armar " + name + ":", e.message || e); (this.bad ||= new Set()).add(name); this.custom.delete(name); return false; }
  }
  _loc(p, n) { let l = p.loc.get(n); if (l === undefined) { l = this.gl.getUniformLocation(p.pr, n); p.loc.set(n, l); } return l; }

  // ---------- texturas ----------
  // fmt: "rgba8" o "rgba16f" (si el equipo puede renderizar en media precisión; si no, cae a rgba8)
  tex(w, h, fmt = "rgba8", mip = false) {
    if (fmt === "rgba16f" && !this.floatRT) fmt = "rgba8";
    const key = w + "x" + h + ":" + fmt + (mip ? ":m" : ""), list = this.free.get(key);
    if (list && list.length) { const t = list.pop(); this.live.add(t); return t; }
    const gl = this.gl, t = { t: gl.createTexture(), fb: gl.createFramebuffer(), w, h, fmt, mip, key };
    gl.bindTexture(gl.TEXTURE_2D, t.t);
    const f32 = fmt === "rgba32f" || fmt === "rg32f"; // datos (no imagen): sin filtrado, se leen con texelFetch
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f32 ? gl.NEAREST : mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f32 ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (fmt === "rgba16f") gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else if (fmt === "rgba32f") gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, null);
    else if (fmt === "rg32f") gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, w, h, 0, gl.RG, gl.FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.t, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.live.add(t); return t;
  }
  release(t) { if (!t || !this.live.has(t)) return; this.live.delete(t); t.age = this.clock; const l = this.free.get(t.key) || []; l.push(t); this.free.set(t.key, l); }
  destroy(t) { if (!t) return; const gl = this.gl; this.live.delete(t); gl.deleteTexture(t.t); gl.deleteFramebuffer(t.fb); }
  // libera texturas sueltas que no se usaron hace rato (al cambiar de tamaño de vista previa, por ejemplo)
  trim() { const gl = this.gl; for (const [k, l] of this.free) { for (const t of l) { gl.deleteTexture(t.t); gl.deleteFramebuffer(t.fb); } } this.free.clear(); }

  // se llama una vez por cuadro: borra las sueltas que no se usan hace 90 cuadros y, si pasan el tope de memoria, las más viejas
  tick() {
    if (++this.clock % 15) return; const old = [], BPP = { rgba16f: 8, rgba32f: 16, rg32f: 8 }; let sum = 0;
    for (const l of this.free.values()) for (const t of l) { t.bytes = t.w * t.h * (BPP[t.fmt] || 4); sum += t.bytes; old.push(t); }
    old.sort((a, b) => a.age - b.age); const max = budgets().pool;
    for (const t of old) { const idle = this.clock - t.age; if (!(idle > 90 || (sum > max && idle > 2))) continue;
      const l = this.free.get(t.key); l.splice(l.indexOf(t), 1); if (!l.length) this.free.delete(t.key); this.gl.deleteTexture(t.t); this.gl.deleteFramebuffer(t.fb); sum -= t.bytes; }
  }
  // sube una imagen, video, canvas, ImageBitmap o VideoFrame; o un arreglo RGBA de w×h
  upload(t, src, w, h) {
    const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, t.t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (ArrayBuffer.isView(src)) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, src);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    if (t.mip) gl.generateMipmap(gl.TEXTURE_2D);
  }
  // textura para un original de tamaño variable (se recrea si cambia el tamaño)
  sourceTex(prev, w, h) {
    if (prev && prev.w === w && prev.h === h) return prev;
    if (prev) this.destroy(prev);
    const gl = this.gl, t = { t: gl.createTexture(), fb: null, w, h, fmt: "rgba8", mip: true, key: "src" };
    gl.bindTexture(gl.TEXTURE_2D, t.t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  // sube un VideoFrame y lo deja en `t` (textura con destino y mipmaps) ya girado y al tamaño de t
  uploadFrame(t, frame, rot) {
    const gl = this.gl, sw = frame.displayWidth, sh = frame.displayHeight; this.rawT = this.sourceTex(this.rawT, sw, sh); while (gl.getError()); this.upload(this.rawT, frame);
    const e = gl.getError(); if (e) throw new Error("la placa no aceptó el cuadro (" + e + ")"); this.pass("rotate", t, { uRot: ((rot / 90) % 4 + 4) % 4 }, { uIn: this.rawT }); if (t.mip) this.mips(t);
  }
  // puntos: n vértices que leen su posición de una textura (partículas). Mezcla: "add" o "over"
  points(name, target, n, uniforms, samplers, blend = "over") {
    const gl = this.gl; let p = this.progs.get("pt:" + name); if (!p) { const [vs, fs] = pointSource(name), pr = gl.createProgram(); gl.attachShader(pr, this._shader(gl.VERTEX_SHADER, vs)); gl.attachShader(pr, this._shader(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(pr); if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr)); p = { pr, loc: new Map(), name }; this.progs.set("pt:" + name, p); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb); gl.viewport(0, 0, target.w, target.h); gl.useProgram(p.pr); gl.uniform2f(this._loc(p, "uRes"), target.w, target.h);
    for (const k in uniforms) { const v = uniforms[k], l = this._loc(p, k); if (l === null) continue; if (typeof v === "number") gl.uniform1f(l, v); else if (v.length === 2) gl.uniform2fv(l, v); else gl.uniform3fv(l, v); }
    let u = 0; for (const k in samplers) { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, (samplers[k] || this.empty).t); gl.uniform1i(this._loc(p, k), u++); }
    gl.enable(gl.BLEND); if (blend === "add") gl.blendFunc(gl.ONE, gl.ONE); else gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.drawArrays(gl.POINTS, 0, n); gl.disable(gl.BLEND);
  }
  // pasada limitada a un rectángulo del destino [x, y, w, h] en píxeles (fila 0 = arriba, como todas las texturas)
  passIn(box, name, target, u, s) { const gl = this.gl; gl.enable(gl.SCISSOR_TEST); gl.scissor(...box); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE); try { this.pass(name, target, u, s); } finally { gl.disable(gl.SCISSOR_TEST); gl.disable(gl.BLEND); } }

  // ---------- pasadas ----------
  // corre el programa `name` hacia `target` (null = el canvas). uniforms: número, [x,y], [x,y,z], [x,y,z,w].
  // samplers: { uIn: tex, uA: tex, ... }
  pass(name, target, uniforms = {}, samplers = {}) {
    const gl = this.gl, p = this.prog(name), w = target ? target.w : this.canvas.width, h = target ? target.h : this.canvas.height;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null); gl.viewport(0, 0, w, h); gl.useProgram(p.pr);
    if (target && target.arr) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, target.t, 0, target.layer); // una capa del historial
    gl.uniform2f(this._loc(p, "uRes"), w, h);
    for (const k in uniforms) {
      const v = uniforms[k], l = this._loc(p, k); if (l === null) continue;
      if (typeof v === "number" || typeof v === "boolean") gl.uniform1f(l, +v);
      else if (v.length === 2) gl.uniform2fv(l, v); else if (v.length === 3) gl.uniform3fv(l, v); else if (v.length === 4) gl.uniform4fv(l, v);
    }
    let unit = 0;
    for (const [k, arr] of p.samplers) { const t = samplers[k] || (arr ? this.emptyArr : this.empty);
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(arr ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, t.t); gl.uniform1i(this._loc(p, k), unit); unit++; }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  // muestra una textura en el canvas del motor (invirtiendo filas) al tamaño de la textura
  present(t) { if (this.canvas.width !== t.w || this.canvas.height !== t.h) { this.canvas.width = t.w; this.canvas.height = t.h; } this.pass("present", null, { uDith: t.fmt === "rgba16f" ? 1 : 0 }, { uIn: t }); }
  // lee píxeles RGBA (fila 0 = arriba)
  read(t, out) {
    if (t.fmt === "rgba16f") { const o = this.tex(t.w, t.h); this.pass("copy", o, {}, { uIn: t }); const px = this.read(o, out); this.release(o); return px; } // solo se leen bytes
    const gl = this.gl, n = t.w * t.h * 4; const buf = out && out.length === n ? out : new Uint8Array(n);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.UNSIGNED_BYTE, buf); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return buf;
  }
  // lee una versión reescalada (para alimentar a los modelos o detectar manchas)
  readScaled(t, w, h) {
    if (t.w === w && t.h === h) return this.read(t);
    let cur = t, tmp = [];
    // bajar de a mitades evita el aliasing cuando la reducción es grande
    while (cur.w / 2 >= w * 1.5 && cur.h / 2 >= h * 1.5) { const n = this.tex(Math.max(1, cur.w >> 1), Math.max(1, cur.h >> 1)); this.pass("down", n, { uHalf: [0.5 / cur.w, 0.5 / cur.h] }, { uIn: cur }); tmp.push(n); cur = n; }
    const o = this.tex(w, h); this.pass("copy", o, {}, { uIn: cur }); const px = this.read(o);
    this.release(o); for (const x of tmp) this.release(x); return px;
  }
  // mipmaps de una textura creada con mip = true (después de dibujar en ella)
  mips(t) { const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, t.t); gl.generateMipmap(gl.TEXTURE_2D); }
  // historial de cuadros para los efectos de tiempo: n capas de w×h. null si no entra en memoria
  ring(w, h, n) {
    const gl = this.gl; while (gl.getError()); const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, w, h, n);
    if (gl.getError() === gl.OUT_OF_MEMORY) { gl.deleteTexture(t); return null; }
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, v);
    return { t, fb: gl.createFramebuffer(), arr: true, w, h, N: n, layer: 0 };
  }
  finish() { const b = new Uint8Array(4), gl = this.gl; gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, b); }

  // ---------- desenfoque piramidal (Kawase dual) ----------
  // devuelve una textura a media resolución con `levels` niveles de desenfoque; prefilter opcional: {name, uniforms}
  pyramid(src, levels, prefilter = null, fmt = "rgba16f") {
    levels = Math.max(1, Math.min(8, levels | 0));
    const chain = []; let w = Math.max(1, src.w >> 1), h = Math.max(1, src.h >> 1);
    let first = this.tex(w, h, fmt);
    if (prefilter) { const pre = this.tex(w, h, fmt); this.pass("down", pre, { uHalf: [0.5 / src.w, 0.5 / src.h] }, { uIn: src }); this.pass(prefilter.name, first, prefilter.uniforms, { uIn: pre }); this.release(pre); } // el umbral, ya a la mitad: cuatro veces menos píxeles
    else this.pass("down", first, { uHalf: [0.5 / src.w, 0.5 / src.h] }, { uIn: src });
    chain.push(first);
    for (let i = 1; i < levels; i++) {
      const prev = chain[i - 1]; if (prev.w < 4 || prev.h < 4) break;
      const n = this.tex(Math.max(1, prev.w >> 1), Math.max(1, prev.h >> 1), fmt); this.pass("down", n, { uHalf: [0.5 / prev.w, 0.5 / prev.h] }, { uIn: prev }); chain.push(n);
    }
    for (let i = chain.length - 1; i > 0; i--) {
      const lo = chain[i], hi = chain[i - 1], n = this.tex(hi.w, hi.h, fmt);
      this.pass("up", n, { uHalf: [0.5 / lo.w, 0.5 / lo.h], uHasA: 0, uAddW: 0 }, { uIn: lo }); this.release(lo); this.release(hi); chain[i - 1] = n;
    }
    return chain[0];
  }
}
