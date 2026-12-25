// Marks that keep their identity: each is made once, then only what changed about it is written, so sixty frames a second hold and focus stays put.
const pool = new Map(), NS = "http://www.w3.org/2000/svg"; let stamp = 1, seq = 0;
/** Text may be a string or a list of [words, class] pairs. */
export function put(parent, id, tag, attrs, text) {
  let n = pool.get(id); if (!n) { n = { el: document.createElementNS(NS, tag), a: {}, t: null }; pool.set(id, n); n.el.dataset.m = id; parent.append(n.el); }
  n.at = stamp; n.seq = seq++;
  for (const k in attrs) { const v = attrs[k]; if (n.a[k] === v) continue; n.a[k] = v; if (v === null || v === undefined) n.el.removeAttribute(k); else n.el.setAttribute(k, v); }
  if (text !== undefined) { const key = typeof text === "string" ? text : JSON.stringify(text); if (n.t !== key) { n.t = key; if (typeof text === "string") n.el.textContent = text; else n.el.replaceChildren(...text.map(([t, c]) => { const x = document.createElementNS(NS, "tspan"); if (c) x.setAttribute("class", c); x.textContent = t; return x; })); } }
  return n.el;
}
export function clear(id) { const n = pool.get(id); if (n) { n.el.remove(); pool.delete(id); } }
/** Takes away what the last picture had and this one does not. */
export function sweep() { for (const [id, n] of pool) if (n.at !== stamp) { n.el.remove(); pool.delete(id); } stamp++; }
/** At rest, the order in the page is the order of reading, however the marks came to be. */
export function tidy(parent) { const l = [...parent.children], w = [...l].sort((a, b) => pool.get(a.dataset.m).seq - pool.get(b.dataset.m).seq); if (l.some((n, i) => n !== w[i])) parent.append(...w); }
