// Zoom de la vista (no cambia el encuadre ni la exportación): se amplía el lienzo con una transformación CSS y se
// recorre arrastrando. El multiplicador es respecto de "Fit" (la imagen entera dentro del escenario).
// Cuando el zoom pasa de ciertos valores, la vista previa se vuelve a dibujar con más píxeles (view.res), para que
// al ampliar no se vea pixelada; eso lo decide app.js (previewDims) y se avisa con onRes().
import { clamp } from "./util.js";

export const ZMIN = 1, ZMAX = 10, PRESETS = [1, 2, 4, 8];
export const view = { z: 1, tx: 0, ty: 0, res: 1, pinching: false, auto: false };
let stage, canvas, onRes = () => { }, ui = {}, resT = 0;

const rect = () => stage.getBoundingClientRect();
const resFor = z => z <= 1.2 ? 1 : z <= 1.8 ? 1.5 : z <= 2.6 ? 2 : 3;
// la imagen no puede salirse del escenario: si es más chica que él en un eje, queda centrada en ese eje
function clampPan() {
  const r = rect(), cw = canvas.width || 1, ch = canvas.height || 1, s0 = Math.min(r.width / cw, r.height / ch);
  const mx = Math.max(0, (cw * s0 * view.z - r.width) / 2), my = Math.max(0, (ch * s0 * view.z - r.height) / 2);
  view.tx = clamp(view.tx, -mx, mx); view.ty = clamp(view.ty, -my, my);
}
function apply() {
  clampPan();
  const idle = view.z === 1 && !view.tx && !view.ty;
  canvas.style.transform = idle ? "" : `translate(${view.tx}px, ${view.ty}px) scale(${view.z})`;
  canvas.style.willChange = idle ? "" : "transform";
  if (ui.label) { ui.label.textContent = (view.z < 10 ? view.z.toFixed(1) : Math.round(view.z)) + "×"; ui.fit.disabled = idle; ui.out.disabled = view.z <= ZMIN + 1e-3; ui.in.disabled = view.z >= ZMAX - 1e-3; }
  stage.classList.toggle("zoomed", !idle);
  clearTimeout(resT); if (view.auto) resT = setTimeout(() => { const r = resFor(view.z); if (r !== view.res) { view.res = r; onRes(); resUI(); } }, 280);
  resUI();
}
// botón "Afinar": se ve solo cuando la resolución no es automática, y se marca cuando el zoom pide más (o menos) píxeles que los dibujados
function resUI() {
  if (!ui.res) return; const need = resFor(view.z) !== view.res; ui.res.hidden = view.auto || (!need && view.z <= 1.001); ui.res.classList.toggle("need", need); ui.res.disabled = !need;
  ui.res.title = need ? "Volver a dibujar la vista con la resolución que pide este zoom (una vez)" : "La vista ya está dibujada para este zoom";
}
export const needsRefine = () => resFor(view.z) !== view.res;
// dibuja una vez más la vista con los píxeles que pide el zoom actual (o con menos si se alejó)
export function refine() { const r = resFor(view.z); if (r !== view.res) { view.res = r; onRes(); } resUI(); }
export function setAuto(on) { view.auto = !!on; apply(); }
export const zoomed = () => view.z > 1.001;
// factor sobre el zoom actual, alrededor de un punto (coordenadas de pantalla; sin punto, el centro)
export function zoomAt(f, cx, cy) {
  const r = rect(), px = cx == null ? 0 : cx - (r.left + r.width / 2), py = cy == null ? 0 : cy - (r.top + r.height / 2);
  const z2 = clamp(view.z * f, ZMIN, ZMAX), k = z2 / view.z;
  view.tx = px - (px - view.tx) * k; view.ty = py - (py - view.ty) * k; view.z = z2; apply();
}
export function zoomTo(z, cx, cy) { zoomAt(z / view.z, cx, cy); }
export function panBy(dx, dy) { view.tx += dx; view.ty += dy; apply(); }
export function fit() { view.z = 1; view.tx = view.ty = 0; if (view.res !== 1) { view.res = 1; onRes(); } apply(); }
// el rótulo con el multiplicador pasa por 1×, 2×, 4×, 8×
export function nextPreset() { const n = PRESETS.find(p => p > view.z + 0.05); zoomTo(n || 1); }

// pellizco con dos punteros: pts = [{x, y}, {x, y}]. Se llama una vez con start() y después con move() en cada movimiento.
let last = null;
const geo = pts => ({ x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2, d: Math.max(8, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)) });
export function pinchStart(pts) { last = geo(pts); view.pinching = true; }
export function pinchMove(pts) { if (!last) return; const g = geo(pts); panBy(g.x - last.x, g.y - last.y); zoomAt(g.d / last.d, g.x, g.y); last = g; }
export function pinchEnd() { last = null; view.pinching = false; }

export function initZoom(o) {
  stage = o.stage; canvas = o.canvas; onRes = o.onRes || onRes;
  ui = { in: o.zin, out: o.zout, fit: o.fit, label: o.label, res: o.res };
  if (ui.res) ui.res.addEventListener("click", refine);
  ui.in.addEventListener("click", () => zoomAt(1.5));
  ui.out.addEventListener("click", () => zoomAt(1 / 1.5));
  ui.fit.addEventListener("click", fit);
  ui.label.addEventListener("click", nextPreset);
  new ResizeObserver(apply).observe(stage);
  apply();
}
