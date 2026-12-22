// Qué puede este equipo: presupuestos de memoria gráfica según la RAM que informa el navegador, y por qué la IA va por CPU.
// navigator.deviceMemory viene redondeado (2, 4, 8…) y falta en Firefox y Safari: sin dato se asume un teléfono medio.
const coarse = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;
export const ram = () => navigator.deviceMemory || (coarse ? 4 : 8);
export const lowMem = () => ram() <= 4;
// bytes: hist1 = historial de una capa de tiempo; histAll = el de todas juntas; pool = texturas sueltas para reutilizar
export function budgets() {
  const m = ram();
  if (m <= 2) return { hist1: 80e6, histAll: 100e6, pool: 32e6 };
  if (m <= 4) return { hist1: 130e6, histAll: 170e6, pool: 64e6 };
  return { hist1: 200e6, histAll: 400e6, pool: 160e6 };
}
// lado largo máximo de una foto en memoria: una de 50 MP ocupa ~200 MB sin contar la copia en la GPU
export const maxPhoto = () => lowMem() ? 4096 : Infinity;
const androidVer = () => { const m = /Android (\d+)/.exec(navigator.userAgent); return m ? +m[1] : 0; };
// explicación para Ajustes cuando no hay WebGPU
export function whyNoWebGPU(renderer = "") {
  const fx = " Los efectos sí usan la placa de video (WebGL).";
  if (!navigator.gpu) return "Este navegador no tiene WebGPU, así que la IA corre en la CPU." + fx;
  if (/powervr|imagination|img /i.test(renderer)) return "Tu placa es PowerVR: Chrome habilita WebGPU en esas placas recién desde Android 16, así que la IA corre en la CPU." + fx + " No es una falla de la app. Para video conviene Profundidad en modo Rápido.";
  if (/xclipse|maleoon/i.test(renderer)) return "Chrome todavía no habilita WebGPU en esta placa de video, así que la IA corre en la CPU." + fx;
  if (androidVer() && androidVer() < 12 && androidVer() !== 10) return "WebGPU necesita Android 12 o más nuevo, así que la IA corre en la CPU." + fx;
  return "Chrome no habilitó WebGPU en este equipo, así que la IA corre en la CPU. Probá actualizar Chrome." + fx;
}
