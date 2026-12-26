// One lamp per service. Local ground: x 0 is the cord, y 0 the cap where the cord ends, y 24 the brim where the light leaves.
import { s } from "../shared/page.js";
export const BRIM = 24;
const SHADE = {
  inpatient: "M-3.5,0H3.5V4.5C11.5,6 16,13.5 16,24H-16C-16,13.5 -11.5,6 -3.5,4.5Z",
  emergency: "M-4,0H4L13.5,24H-13.5Z",
  maternity: "M-3.5,0H3.5V4.6A10.4,10.4 0 1 1 -3.5,4.6Z",
};
const SIGN = { // cut out of the shade: a bed, a cross, a child within
  inpatient: "M-9,12.5h1.8v4.7h3.2v-1.9h3.3v1.9H9v4.3H7.2v-2.1H-7.2v2.1H-9Z",
  emergency: "M-1.8,9H1.8V12.7H5.5V16.3H1.8V20H-1.8V16.3H-5.5V12.7H-1.8Z",
  maternity: "M-3.6,14.4a3.6,3.6 0 1 0 7.2,0a3.6,3.6 0 1 0 -7.2,0Z",
};
const CENTER = { inpatient: 17, emergency: 14.5, maternity: 14.4 };
/** Half the width of each shade, and the edge its light leaves from. */
export const HALF = { inpatient: 16, emergency: 13.5, maternity: 10.4 };
const LIP = { inpatient: "M-16,24H16", emergency: "M-13.5,24H13.5", maternity: "M-8.5,20A10.4,10.4 0 0 0 8.5,20" }, EDGE = { inpatient: 16, emergency: 13.5, maternity: 8.5 };
export const shade = (k) => s("g", { class: "lamp" }, s("path", { class: "shade", d: SHADE[k] }), s("path", { class: "sign", d: SIGN[k], "data-c": CENTER[k] }));
/** On its side for the phone, a lamp keeps its sign upright. */
export const turn = (root, on) => { for (const p of root.querySelectorAll(".sign")) p.setAttribute("transform", on ? `translate(0 ${p.dataset.c === "17" ? 14.6 : p.dataset.c}) rotate(90) scale(${p.dataset.c === "17" ? .84 : 1}) translate(0 ${-p.dataset.c})` : ""); };
/** The light, any length: it opens a little as it falls. */
export const light = (k, long) => { const w = (EDGE[k] + long * .23).toFixed(1); return `${LIP[k]}L${w},${(BRIM + long).toFixed(1)}H-${w}Z`; };
export const picture = (k) => s("svg", { width: 34, height: 27, viewBox: "-17 -1 34 27", "aria-hidden": "true" }, shade(k));

/** The four corners that mark something not in the record, with the sign of the lamp that would hang there. */
export const corners = (k) => s("g", { class: "lamp" }, s("path", { class: "corner", d: "M-10,8V3H-5M5,3H10V8M10,18V23H5M-5,23H-10V18" }), k ? s("g", { transform: `translate(0 ${13 - CENTER[k]})` }, s("path", { class: "sign", d: SIGN[k], "data-c": CENTER[k] })) : null);
/** Small pictures for the key beside the pull: a lamp alight, a pair the line runs between, a lamp out, and one that went out before the notice. */
export const sign = (kind, k) => {
  if (kind === "knot") return s("svg", { width: 24, height: 24, viewBox: "-12 -12 24 24", "aria-hidden": "true" }, s("path", { class: "knot", d: "M0,-5L5,0L0,5L-5,0Z" }));
  const g = kind === "open" ? [s("path", { class: "beam", fill: "url(#light)", transform: "translate(0 2)", d: light(k, 16) }), shade(k)] : kind === "may" ? [s("g", { class: "wide may", transform: "scale(.72)" }, shade(k)), s("path", { class: "dots past", d: "M-1,20h2v2h-2ZM-1,25h2v2h-2Z" }), s("g", { class: "wide", transform: "translate(0 29) scale(.72)" }, shade(k))] : kind === "out" ? [s("g", { class: "out" }, shade(k))] : kind === "gone" ? [s("g", { class: "gone" }, shade(k)), s("path", { class: "beamline", d: "M-19,27H19" })] : [s("g", { class: "lost" }, corners(k))];
  return s("svg", { width: 24, height: kind === "may" ? 30 : 24, viewBox: kind === "may" ? "-19 -1 38 48" : "-20 -3 40 40", "aria-hidden": "true" }, g);
};
