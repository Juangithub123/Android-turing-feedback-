// Ajustes para pantallas táctiles: clase "coarse" en <body> y barra de scroll vertical para los paneles.
// (La guarda de los deslizadores es CSS: ver "body.coarse input[type=range]" en index.html.)
import { clamp } from "./util.js";

const mq = matchMedia("(pointer: coarse)");
const sync = () => document.body.classList.toggle("coarse", mq.matches);
sync(); mq.addEventListener && mq.addEventListener("change", sync);

const sheet = document.getElementById("sheet"), bar = document.createElement("div"), thumb = document.createElement("i");
bar.className = "sbar"; bar.append(thumb); sheet.appendChild(bar);
let panel = null;
const activePanel = () => [...sheet.querySelectorAll(".panel")].find(p => !p.hidden && p.offsetParent !== null) || null;

function update() {
  const p = activePanel(); panel = p;
  if (!p) { bar.classList.remove("on"); return; }
  const over = p.scrollHeight - p.clientHeight > 2;
  bar.classList.toggle("on", over); if (!over) return;
  const sr = sheet.getBoundingClientRect(), pr = p.getBoundingClientRect();
  bar.style.top = pr.top - sr.top + "px"; bar.style.height = pr.height + "px";
  const trackH = pr.height - 8, th = Math.max(36, trackH * p.clientHeight / p.scrollHeight), room = trackH - th, max = p.scrollHeight - p.clientHeight;
  thumb.style.height = th + "px"; thumb.style.top = 4 + (max ? p.scrollTop / max : 0) * room + "px";
}
let raf = 0; const soon = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; update(); }); };
sheet.addEventListener("scroll", soon, true);
addEventListener("resize", soon);
// cambios de pestaña, contenido que crece o se achica
new MutationObserver(soon).observe(sheet, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden", "class", "style"] });
new ResizeObserver(soon).observe(sheet);
mq.addEventListener && mq.addEventListener("change", soon);
setInterval(() => { const p = activePanel(); if (p && (p !== panel || p.scrollHeight !== p._sh)) { p._sh = p.scrollHeight; update(); } }, 500);

// arrastrar la perilla, o tocar la pista para ir a esa altura
let drag = null;
bar.addEventListener("pointerdown", e => {
  const p = activePanel(); if (!p) return; e.preventDefault(); bar.setPointerCapture(e.pointerId);
  const tr = thumb.getBoundingClientRect(), onThumb = e.clientY >= tr.top - 10 && e.clientY <= tr.bottom + 10;
  const br = bar.getBoundingClientRect(), trackH = br.height - 8, th = tr.height, room = Math.max(1, trackH - th), max = p.scrollHeight - p.clientHeight;
  if (!onThumb) p.scrollTop = clamp((e.clientY - br.top - 4 - th / 2) / room, 0, 1) * max;
  const t0 = thumb.getBoundingClientRect(); drag = { y: e.clientY, top: p.scrollTop, k: max / room, off: onThumb ? 0 : 0, t0 };
  bar.classList.add("drag");
});
bar.addEventListener("pointermove", e => { if (!drag) return; const p = activePanel(); if (p) p.scrollTop = drag.top + (e.clientY - drag.y) * drag.k; });
["pointerup", "pointercancel"].forEach(n => bar.addEventListener(n, () => { drag = null; bar.classList.remove("drag"); }));
