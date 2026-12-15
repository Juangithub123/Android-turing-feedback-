// Pixel sorting en la GPU (WebGL2). Mismos parámetros que la versión de CPU (cpu.js): tramos por umbral, bordes o
// línea entera, largo máximo con variación, guía, ángulo libre y animaciones. Hace falta EXT_color_buffer_float
// (texturas de 32 bits como destino); sin eso, o con líneas de más de 8192 px, devuelve false y se usa la CPU.
//
// Cómo funciona: cada línea de la imagen (en la dirección del ordenamiento) es una fila de una textura de datos.
// Cada elemento lleva su color empaquetado y una clave compuesta "comienzo del tramo · 1024 + clave", así un único
// ordenamiento bitonic de la fila entera deja cada tramo ordenado en su lugar. El bitonic necesita log2(N)·(log2(N)+1)/2
// pasadas (66 para 2048 px), todas en la GPU: no se lee nada a la CPU. El modo "Ir ordenando" usa pasadas de pares
// e impares, que mueven cada píxel como mucho un lugar por pasada: con pocas pasadas el ordenamiento queda a medias.
import { sortParams } from "./cpu.js";

const KEYS = { luma: 0, hue: 1, sat: 2, r: 3, g: 4, b: 5 }, SPANS = { thr: 0, edge: 1, rand: 2, all: 3 };
export const canGpuSort = E => !!E.f32RT;
// "Auto": lo que haya dicho la medición de este equipo (gpu: true/false); sin medición, la GPU salvo que sea una
// GPU por software (SwiftShader, llvmpipe), donde la CPU es varias veces más rápida.
export const sortPref = { gpu: null };
export const autoGpu = E => sortPref.gpu ?? !/swiftshader|llvmpipe|softpipe|software/i.test(E.renderer || "");

// cur: textura de entrada; guide: textura o null; dst: destino (cualquier tamaño, normalmente el de la salida);
// tmp(w, h, fmt): texturas que se liberan al final del cuadro. Devuelve el número de pasadas, o 0 si no se pudo.
export function gpuSort(E, cur, guide, dst, p, t, tmp) {
  if (!E.f32RT) return 0;
  const q = sortParams(p, t), k = +p.res || 1, w = Math.max(8, Math.round(dst.w * k)), h = Math.max(8, Math.round(dst.h * k));
  const a = (((q.ang % 360) + 360) % 360) * Math.PI / 180, z = v => Math.abs(v) < 1e-9 ? 0 : v, c = z(Math.cos(a)), s = z(Math.sin(a));
  const n = Math.max(2, Math.ceil(Math.abs(w * c) + Math.abs(h * s) - 1e-6)), lines = Math.max(1, Math.ceil(Math.abs(w * s) + Math.abs(h * c) - 1e-6));
  if (n > 8192 || lines > 8192) return 0;
  const N = 1 << Math.ceil(Math.log2(n)), map = { uImg: [w, h], uLn: [n, lines], uD: [c, s], uE: [-s, c] };
  const useG = !!guide, gUse = p.gUse || "both", key = KEYS[p.key] ?? 0;
  let A = tmp(N, lines, "rgba32f"), B = tmp(N, lines, "rgba32f"), passes = 0;
  E.pass("ps_prep", A, { ...map, uGKey: useG && (gUse === "both" || gUse === "key") ? 1 : 0, uGCut: useG && (gUse === "both" || gUse === "cuts") ? 1 : 0,
    uGPix: useG && gUse === "pixels" ? 1 : 0, uKey: key, uCutKey: key, uSpan: SPANS[p.span] ?? 0, uLo: Math.min(q.lo, q.hi), uHi: Math.max(q.lo, q.hi),
    uEdge: p.edge, uDrift: Math.round(q.drift * n) }, { uIn: cur, uGuide: guide || cur }); passes++;
  for (let st = 1; st < N; st *= 2) { E.pass("ps_scan", B, { uStep: st }, { uIn: A }); [A, B] = [B, A]; passes++; }
  let R = tmp(N, lines, "rg32f"), R2 = tmp(N, lines, "rg32f");
  E.pass("ps_key", R, { uBaseLen: Math.max(2, Math.round(q.len * n)), uRand: p.rand, uRev: p.rev ? 1 : 0 }, { uIn: A }); passes++;
  if (q.steps != null) for (let i = 0; i < q.steps; i++) { E.pass("ps_oe", R2, { uPar: i & 1, uN: n }, { uIn: R }); [R, R2] = [R2, R]; passes++; }
  else for (let kk = 2; kk <= N; kk *= 2) for (let j = kk >> 1; j > 0; j >>= 1) { E.pass("ps_bit", R2, { uK: kk, uJ: j }, { uIn: R }); [R, R2] = [R2, R]; passes++; }
  E.pass("ps_out", dst, { ...map, uK: w / dst.w }, { uIn: cur, uS: R }); passes++;
  return passes;
}
