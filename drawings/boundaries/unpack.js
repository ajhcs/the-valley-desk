// Numbers written as text: five bits to a letter, the lowest first, the sign in the lowest bit. scripts/drawings/boundaries-map.mjs writes them.
export const LETTERS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";
const VALUE = new Uint8Array(128); for (let i = 0; i < 64; i++) VALUE[LETTERS.charCodeAt(i)] = i;
export function numbers(text) { const out = []; let v = 0, up = 0; for (let i = 0; i < text.length; i++) { const c = VALUE[text.charCodeAt(i)]; v += (c & 31) * 2 ** up; if (c > 31) up += 5; else { out.push(v % 2 ? -(v + 1) / 2 : v / 2); v = up = 0; } } return out; }
/** Lines of points: how many, then the step to each from the one before. q is how many steps make one unit of the ground. */
export function lines(text, q) { const n = numbers(text), out = []; let x = 0, y = 0; for (let i = 0; i < n.length;) { const l = []; for (let k = n[i++]; k; k--) l.push([(x += n[i++]) / q, (y += n[i++]) / q]); out.push(l); } return out; }
