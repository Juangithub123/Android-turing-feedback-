// Grupos de capas. La pila sigue siendo una lista: un grupo es una capa "group" seguida de sus miembros (L.grp = id del grupo).
export const members = (stack, i) => { let n = 0; const id = stack[i].id; while (i + 1 + n < stack.length && stack[i + 1 + n].grp === id) n++; return n; };
export const blockLen = (stack, i) => stack[i].type === "group" ? 1 + members(stack, i) : 1;
// un miembro que quedó separado de su grupo deja de pertenecer; no hay grupos dentro de grupos
export function fixGroups(stack) { let cur = null; for (const L of stack) { if (L.type === "group") { delete L.grp; cur = L.id; } else if (L.grp !== cur || !cur) { delete L.grp; cur = null; } } return stack; }
// mueve la capa (o el grupo entero) de la fila a; b: fila donde queda, contada sin la que se mueve. Devuelve si algo cambió
export function moveRow(stack, a, b) {
  const L = stack[a], n = blockLen(stack, a);
  if (n > 1 || L.type === "group") { // grupo: va entero y nunca adentro de otro
    let pos = b > a ? b + 1 : b; if (pos > a && pos < a + n) pos = a + n + 1; pos = Math.max(0, Math.min(stack.length, pos));
    const up = pos <= a; while (pos > 0 && pos < stack.length && stack[pos].grp && stack[pos].grp !== L.id) pos += up ? -1 : 1;
    if (pos >= a && pos <= a + n) return false; const bl = stack.splice(a, n); stack.splice(pos > a ? pos - n : pos, 0, ...bl); fixGroups(stack); return true;
  }
  if (b < 0 || b >= stack.length) { if (L.grp && b >= stack.length) { delete L.grp; return true; } return false; }
  if (a === b) return false;
  if (b === a + 1 && L.grp && (!stack[b] || stack[b].grp !== L.grp)) { delete L.grp; return true; } // la última del grupo, hacia abajo: primero sale
  if (b === a - 1 && !L.grp) { const p = stack[b], g = p.type === "group" ? p.id : p.grp; if (g) { L.grp = g; return true; } } // justo debajo de un grupo, hacia arriba: primero entra
  stack.splice(a, 1); stack.splice(b, 0, L); const p = stack[b - 1], q = stack[b + 1], was = L.grp; delete L.grp;
  if (q && q.grp) L.grp = q.grp; else if (p && was && (p.id === was || p.grp === was)) L.grp = was;
  fixGroups(stack); return true;
}
export function groupWith(stack, i, header) { // arma un grupo con la capa i y la de abajo
  const take = [i, i + 1].filter(k => stack[k] && stack[k].type !== "group" && !stack[k].grp); for (const k of take) stack[k].grp = header.id; stack.splice(i, 0, header); fixGroups(stack);
}
