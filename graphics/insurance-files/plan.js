// Where everything stands, from the width there is. No drawing here.
const pen = document.createElement("canvas").getContext("2d");
export const wide = (t, px, bold) => { pen.font = `${bold ? 600 : 400} ${px}px "IBM Plex Sans"`; return pen.measureText(t).width; };
/** Long words may break where a reader would break them; the hyphen shows only then. */
export const soft = (t) => t.replace(/(Jeffer(?=son)|Hos(?=pital)|Pennsyl|Mont(?=gomery)|Phila(?=delphia)|Presby|Christo|Willing|Phoenix|Concord|Quaker|Norris|Emer(?=gency)|Rehabili|Advan(?=tage)|Pennsyl)(?=[a-z])/g, "$1\u00AD").replace(/([/_])(?=\S)/g, "$1\u200B");

export function plan({ W, H, n, others, more, all }) {
  const side0 = Math.max(28, W * .045), phone = W < 700 || (W - 2 * side0 - 245 - (more ? 36 : 0) - (n - 1) * 8) / n < 102, M = phone ? 16 : Math.round(Math.min(88, Math.max(28, W * (W < 1250 ? .045 : .055)))), inner = W - 2 * M, g = phone ? (n > 4 ? 4 : 5) : 8;
  const side = W >= 1250, L = { W, H, M, phone, side, g, title: phone ? 22 : H < 720 ? 20 : 34, plus: phone ? 40 : 28 };
  L.more = more; const extra = more ? L.plus + 8 : 0;
  if (phone) { L.name = 0; L.x = []; L.within = n > 4; L.cw = (inner - (n - 1) * g - (L.within ? 0 : 58)) / n; L.x = Array.from({ length: n }, (_, i) => M + i * (L.cw + g)); L.count = W - M; L.rest = L.wide = false; L.small = 48; L.big = 48; L.at = new Map(); L.pitch = 0; return L; }
  L.name = W < 1000 ? 181 : 184; L.count = W - M;
  const tot = W >= 1150 ? 66 : 44, room = inner - L.name - tot, want = Math.min(156, Math.max(96, (W < 1250 ? 640 : 630) / n)); L.wide = W >= 1150; L.rest = L.wide && all;
  L.cw = Math.min(L.rest ? want : L.wide ? 260 : 170, (room - (L.rest ? 300 : 20) - extra - (n - 1) * g) / n); L.x = Array.from({ length: n }, (_, i) => M + L.name + i * (L.cw + g));
  if (L.wide && !L.rest) L.count = Math.min(L.count, L.x.at(-1) + L.cw + extra + 110); // the totals stay beside the cards they belong to
  L.at = new Map(); L.pitch = 0;
  if (L.rest) {
    L.rx = L.x.at(-1) + L.cw + extra + 32; let breaks = 0; others.forEach((x, i) => { if (i && x.band !== others[i - 1].band) breaks++; }); const span = L.count - tot - L.rx, apart = 9; L.pitch = Math.min(16, (span - breaks * apart) / others.length); let X = L.rx;
    others.forEach((x, i) => { if (i && x.band !== others[i - 1].band) X += apart; L.at.set(x.ccn, X); X += L.pitch; });
  }
  return L;
}
/** How tall the insurers' rows are, once it is known where they begin. tall is what the longest filed name on a shared card needs. */
export function heights(L, y0, rows, open, tall) {
  if (L.phone) return; const shared = rows.filter((r) => r.shared).length, rest = rows.length - shared, room = L.H - y0 - (L.rest ? 74 : 100);
  L.small = L.H < 720 ? 19 : L.H < 960 ? (tall > 40 || open || L.rest ? 20 : 21) : 24; const spare = room - rest * L.small - (open ? Math.max(0, open - L.small) : 0), each = spare / Math.max(1, shared);
  L.big = shared > 7 ? Math.max(L.small, Math.min(48, each)) : Math.min(Math.max(each, 23), Math.max(40, tall)); if (L.big < 51 && L.big > 45 && tall > 40) L.big = 51; if (L.big < 38 && shared <= 6 && !open) L.big = L.H < 720 ? 36 : 37;
}
/** The pieces of one insurer's card. Neighbors that both name it meet; elsewhere the card ends inside the file's edge. */
export function runs(on, L, apart) {
  const inset = L.phone ? 3 : 6;
  return on.map((yes, i) => { if (!yes) return null; const first = apart || !on[i - 1], last = apart || !on[i + 1], a = L.x[i] + (first ? inset : -L.g / 2), b = L.x[i] + L.cw - (last ? inset : -L.g / 2); return { x: a, w: b - a + (last ? 0 : .5), first, last, text: b - a - (first ? 8 : 16) - (last ? 6 : 4) }; });
}
/** How many lines a text takes in this width, breaking at spaces. */
export function lines(t, w) { let n = 1, x = 0; for (const p of t.split(" ")) { const a = wide(p, 13), gap = x ? wide(" ", 13) : 0; if (a > w) return 9; if (x + gap + a > w) { n++; x = a; } else x += gap + a; } return n; }
/** A filed name in at most n lines of this width; one that is longer ends in an ellipsis, so it is seen to be shortened. */
export function cut(t, w, n) { if (lines(t, w) <= n) return t; const p = t.split(" "); while (p.length > 1) { p.pop(); const s = `${p.join(" ").replace(/([\s,(/&-]|\s(and|of|of New))+$/i, "")}…`; if (lines(s, w) <= n) return s; } let s = p[0]; while (s.length > 3 && wide(`${s}…`, 13) > w) s = s.slice(0, -1); return `${s}…`; }
