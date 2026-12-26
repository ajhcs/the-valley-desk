// Every kind of stay as a pin that stands on its payment with no complication: a small head for a complication, a large one for a major complication.
import { s } from "../shared/page.js";
import { ORDER, SYSTEMS } from "./data.js";

const pen = document.createElement("canvas").getContext("2d"), seen = new Map();
export const wide = (t, size = 13, weight = 400) => { const k = `${size}|${weight}|${t}`; if (!seen.has(k)) { pen.font = `${weight} ${size}px "IBM Plex Sans"`; seen.set(k, pen.measureText(t).width); } return seen.get(k); };
export const forget = () => seen.clear();
/** Breaks a name into lines no wider than room. */
export const wrap = (t, room, size, weight) => t.split(" ").reduce((a, w) => { const l = a.at(-1); if (l && wide(`${l} ${w}`, size, weight) <= room) a[a.length - 1] = `${l} ${w}`; else a.push(w); return a; }, []);
export const hits = (a, b, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

const f = (v) => v.toFixed(1), dot = (x, y, r) => `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 1 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 1 ${f(-2 * r)} 0Z`;
/** One pin, w wide from x on the line y. p and r are how far the two heads stand above the line, in pixels; apart (0 to 1) sets them on stems of their own.
    A head with a hole is one payment for either complication. Nothing added is a flat foot. */
export function pin({ x, w, p, r, y, apart = 0, kind }) {
  const c = x + w / 2, d = apart && kind !== "1" && kind !== "m" ? Math.min(w * .21, 9) * apart : 0, t = Math.max(.6, Math.min(w * .075, 1.7)), R = Math.max(1.5, Math.min(w * (apart ? .27 : .36), 7)), q = R * .62, foot = Math.min(w * .38, 11);
  const stem = (at, h) => `M${f(at - t)} ${f(y)}V${f(y - h)}H${f(at + t)}V${f(y)}Z`, out = [`M${f(c - foot)} ${f(y - 1)}H${f(c + foot)}V${f(y + 1)}H${f(c - foot)}Z`]; if (kind === "1") return `M${f(c - foot)} ${f(y - 1.4)}H${f(c + foot)}V${f(y + 1.4)}H${f(c - foot)}Z`;
  if (kind === "e") { const k = R * .48; out.push(stem(c, Math.max(0, r - R)), dot(c, y - r, R), `M${f(c - k)} ${f(y - r)}a${f(k)} ${f(k)} 0 1 0 ${f(2 * k)} 0a${f(k)} ${f(k)} 0 1 0 ${f(-2 * k)} 0Z`); return out.join(""); }
  if (p > 0) { if (d) out.push(stem(c - d, p)); out.push(dot(c - d, y - p, q)); } if (r > 0) out.push(stem(c + d, r), dot(c + d, y - r, R)); return out.join("");
}

/** The parts of the body shared out over so many rows, in order, the rows as even as they can be. */
export function rowsOf(sys, n, gap) {
  const size = ([, l]) => l.length + gap, N = sys.length, best = Array.from({ length: n + 1 }, () => Array(N + 1).fill(1e9)), cut = Array.from({ length: n + 1 }, () => Array(N + 1).fill(0)); best[0][0] = 0;
  for (let k = 1; k <= n; k++) for (let i = 1; i <= N; i++) { let sum = 0; for (let j = i - 1; j >= 0; j--) { sum += size(sys[j]); const v = Math.max(best[k - 1][j], sum); if (v < best[k][i]) { best[k][i] = v; cut[k][i] = j; } } }
  const out = []; for (let k = n, i = N; k > 0 && i > 0; k--) { out.unshift(sys.slice(cut[k][i], i)); i = cut[k][i]; } return out.filter((r) => r.length);
}

/** Where every pin and name belongs. The part of the body in hand stands first, in a row of its own, wider and taller, with its own scale written beside it; the others keep theirs. */
export function layout({ kinds, tall, W, H, part }) {
  const phone = W < 500, left = phone ? 42 : 46, gapW = phone ? 9 : 12, least = phone ? 6 : 6.4, order = (l) => [...l].sort((a, b) => b.r - a.r || b.p - a.p || (a.id < b.id ? -1 : 1)), sys = ORDER.map((id) => [id, order(kinds.filter((k) => k.sys === id))]).filter(([, l]) => l.length);
  const share = (list) => { const all = list.reduce((t, [, l]) => t + l.length * least + gapW, 0), n = Math.max(1, Math.min(list.length, Math.ceil(all / (W - left)))); return list.length ? rowsOf(list, n, gapW / least) : []; }, high = (row) => Math.max(.6, ...row.flatMap(([, l]) => l.map((k) => (tall.get(k.id) ?? k.r) - 1)));
  const head = phone ? 26 : 24, foot = phone ? 50 : 46, base = share(sys), u = Math.max(phone ? 24 : 22, Math.min(46, (H - base.length * (head + foot)) / base.reduce((t, r) => t + high(r), 0)));
  const mine = sys.find(([id]) => id === part), rows = [...(mine ? [[mine]] : []), ...share(sys.filter(([id]) => id !== part))], at = new Map(), out = [], names = []; let y = 0;
  rows.forEach((r, i) => {
    const wideRow = mine && i === 0, U = wideRow ? Math.max(44, Math.min(72, u * 1.8)) : u, up = high(r), count = r.reduce((t, [, l]) => t + l.length, 0), each = Math.min(wideRow ? 38 : 15, (W - left - gapW * (r.length - 1)) / count); y += head + up * U + (wideRow ? 6 : 0); let x = left;
    const groups = r.map(([id, l]) => { const from = x; for (const k of l) { at.set(k.id, { x, w: each, y, p: (k.p - 1) * U, r: (k.r - 1) * U, row: i, apart: wideRow && each > 9 ? 1 : 0, kind: k.kind }); x += each; } const g = { id, from, to: x, first: l[0].id, last: l.at(-1).id, name: wideRow ? SYSTEMS[id][0] : SYSTEMS[id][1], count: l.length }; x += gapW; return g; });
    const said = wideRow ? [{ id: groups[0].id, name: groups[0].name, w: wide(groups[0].name, 16, 600), x: left, line: 0, lead: null, mid: (groups[0].from + groups[0].to) / 2, open: true }] : under(groups, [], W, left), lines = 1 + Math.max(0, ...said.map((o) => o.line));
    for (const o of said) names.push({ ...o, row: i, y: y + 10 + o.line * 17 }); out.push({ y, u: U, top: up, groups, wide: wideRow, end: x - gapW, from: y - up * U - head, to: y + 8 }); y += 14 + lines * 17 + (wideRow ? 12 : 0);
  });
  return { u, at, rows: out, names, left, W, H: y + 4, phone };
}

/** The names on the lines under one strip, line by line: in the middle of the bracket if that is free, else hung lower from it.
    No name may cover the place from which a name still to come must hang, so that the outer ones of a crowd go first and every group gets its name. */
function under(groups, taken, W, left) {
  const names = [...taken], hangs = (g) => { const span = g.to - g.from; return (span < 24 ? [.5] : [.5, .25, .75, .1, .9, .02, .98]).map((q) => g.from + span * q); };
  const clear = (m, line) => !names.some((b) => b.line < line && m > b.x - 4 && m < b.x + b.w + 4), any = (g, line) => hangs(g).some((m) => clear(m, line)); let rest = [...groups].sort((a, b) => b.count - a.count);
  for (let line = 0; line < 7 && rest.length; line++) for (const g of [...rest]) {
    const w = wide(g.name), mid = (g.from + g.to) / 2, keep = (x) => Math.max(left - 30, Math.min(W - w, x)), others = rest.filter((o) => o !== g), beside = names.filter((b) => b.line === line).flatMap((b) => [b.x + b.w + 9.5, b.x - 9.5 - w]), past = others.flatMap((o) => hangs(o).slice(0, 1)).flatMap((m) => [m + 5.5, m - 5.5 - w]);
    const free = (x) => !names.some((b) => b.line === line && x < b.x + b.w + 9 && b.x < x + w + 9) && !names.some((b) => b.lead != null && b.line > line && b.lead > x - 5 && b.lead < x + w + 5) && others.every((o) => !any(o, line + 1) || hangs(o).some((m) => (m < x - 5 || m > x + w + 5) && clear(m, line + 1)));
    const spots = line === 0 ? [mid - w / 2, g.from, g.to - w].map(keep).filter((x) => x >= g.from - 14 && x + w <= g.to + 14).map((x) => [x, null]) : (any(g, line) ? hangs(g).filter((m) => clear(m, line)) : [mid]).flatMap((m) => [m - w / 2, m - w * .75, m - w * .25, m - w + 2, m - 2, ...beside, ...past].map((x) => [keep(x), m])).filter(([x, m]) => m >= x && m <= x + w);
    const done = spots.find(([x]) => free(x)); if (done) { names.push({ id: g.id, name: g.name, w, x: done[0], line, lead: done[1], mid }); rest = rest.filter((o) => o !== g); }
  }
  return names;
}
export const text = (x, y, t, cls = "", anchor = "start") => s("text", { x: f(x), y: f(y), class: cls, "text-anchor": anchor }, t);
