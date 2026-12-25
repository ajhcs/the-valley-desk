// Packs the ground of the "boundaries" drawing: node scripts/drawings/boundaries-map.mjs FROM VIEWS.json
// FROM holds geo.json, main.json and streets-COUNTY.json, cut from Census TIGER/Line 2020 (one unit is 1/50 of 111 meters). VIEWS.json is a list of [border, county a, county b, radius, whole, x, y, width],
// where the glass comes to rest over each boundary. What no view can show is left out: small streets away from every close view, and pieces shorter than the drawing ever draws.
// near.json is Philadelphia and all that a view of one of its boundaries can show; far.json is the rest. Numbers are written as text, five bits to a letter, each point from the one before it.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import esbuild from "esbuild";
import { LETTERS } from "../../drawings/boundaries/unpack.js";

const [, , from, viewsFile] = process.argv; if (!viewsFile) throw new Error("Say where the map files and the views are.");
const to = join(resolve(dirname(fileURLToPath(import.meta.url)), "../.."), "drawings/boundaries"), read = (f) => JSON.parse(readFileSync(f, "utf8")), HOME = "42101", SHORT = 10;
const number = (v) => { let s = ""; v = v < 0 ? -2 * v - 1 : 2 * v; while (v >= 32) { s += LETTERS[32 + (v & 31)]; v >>= 5; } return s + LETTERS[v]; }, numbers = (l) => l.map(number).join("");
const points = (o) => { const p = []; let x = 0, y = 0; for (let i = 0; i < o.length; i += 2) p.push([(x += o[i]), (y += o[i + 1])]); return p; };
const boxOf = (p) => p.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]), across = (b) => Math.hypot(b[2] - b[0], b[3] - b[1]);
/** Lines as counts and steps, each line starting from the end of the last. */
const pack = (lines) => { let x = 0, y = 0, s = ""; for (const l of lines) { s += number(l.length); for (const q of l) { s += number(q[0] - x) + number(q[1] - y); [x, y] = q; } } return s; };

/* what the views can show */
const CELL = 600, cells = (b, f) => { for (let i = Math.floor(b[0] / CELL); i <= b[2] / CELL; i++) for (let j = Math.floor(b[1] / CELL); j <= b[3] / CELL; j++) if (f(`${i},${j}`)) return true; return false; };
function sight(views, reach) {
  const grid = new Map(); for (const [, , , , , x, y, w] of views) { const v = { x: x * 50, y: y * 50, r: w * 50 * reach }; cells([v.x - v.r, v.y - v.r, v.x + v.r, v.y + v.r], (k) => { (grid.get(k) ?? grid.set(k, []).get(k)).push(v); }); }
  return (b) => cells(b, (k) => grid.get(k)?.some((v) => Math.hypot(Math.max(b[0], Math.min(v.x, b[2])) - v.x, Math.max(b[1], Math.min(v.y, b[3])) - v.y) < v.r));
}
const views = read(viewsFile), close = sight(views.filter((v) => v[7] < 24), .75), home = sight(views.filter((v) => v[1] === HOME || v[2] === HOME), .6), any = sight(views, .75);

/** Joins pieces that meet end to end, the straightest first, up to a length that still fits the tiles they are drawn in. */
function joined(lines, most) {
  const at = new Map(), key = (q) => `${q[0]},${q[1]}`, used = new Set(), out = []; lines.forEach((l, i) => { for (const q of [l[0], l.at(-1)]) (at.get(key(q)) ?? at.set(key(q), new Set()).get(key(q))).add(i); });
  for (const i of lines.keys()) {
    if (used.has(i)) continue; used.add(i); let line = [...lines[i]];
    for (const end of [true, false]) for (;;) {
      const [tip, before] = end ? [line.at(-1), line.at(-2)] : [line[0], line[1]]; let best = null;
      for (const j of at.get(key(tip)) ?? []) { if (used.has(j)) continue; const l = key(lines[j][0]) === key(tip) ? lines[j] : [...lines[j]].reverse(), a = Math.atan2(tip[1] - before[1], tip[0] - before[0]) - Math.atan2(l[1][1] - tip[1], l[1][0] - tip[0]), bend = Math.abs(Math.atan2(Math.sin(a), Math.cos(a))); if (!best || bend < best.bend) best = { bend, j, l }; }
      if (!best) break; const next = end ? [...line, ...best.l.slice(1)] : [...best.l.slice(1).reverse(), ...line]; if (across(boxOf(next)) > most) break; used.add(best.j); line = next;
    }
    out.push(line);
  }
  return out;
}
/** Along a curve that keeps neighbors together, so that the steps between lines are short. */
const curve = ([x, y]) => { let r = 0; x = (x + 40000) >> 5; y = (y + 40000) >> 5; for (let s = 2048; s; s >>= 1) { const a = x & s ? 1 : 0, b = y & s ? 1 : 0; r += s * s * ((3 * a) ^ b); if (!b) { if (a) { x = 4095 - x; y = 4095 - y; } [x, y] = [y, x]; } } return r; };
const roads = (list, most) => pack(joined(list, most).map((l) => [curve(l[0]), l]).sort((a, b) => a[0] - b[0]).map((x) => x[1])), long = (list) => list.map(points).filter((l) => across(boxOf(l)) >= SHORT);

const both = (a, b) => (a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : b), G = read(join(from, "geo.json")), boxes = []; for (const [a, b, o] of G.arcs) for (const i of [a, b]) if (i >= 0) boxes[i] = both(boxes[i], boxOf(points(o)));
const city = boxes.filter((_, i) => G.ids[i].startsWith(HOME)).reduce(both, null), touches = (b, c) => b[0] < c[2] && b[2] > c[0] && b[1] < c[3] && b[3] > c[1];
const own = new Set(G.ids.flatMap((id, i) => (id.startsWith(HOME) || home(boxes[i]) ? [i] : []))), mine = (i) => own.has(i), water = G.water.map((rings) => rings.map(points)).filter((r) => { const b = boxOf(r[0]); return across(b) > 60 || any(b); }), nearWater = (r) => { const b = boxOf(r[0]); return touches(b, city) || home(b); }, main = long(read(join(from, "main.json")));
function part(is) {
  const arcs = G.arcs.filter(([a, b]) => (mine(a) || mine(b)) === is), names = [""], at = new Map([["", 0]]), name = (n) => at.get(n) ?? (at.set(n, names.push(n) - 1), names.length - 1); let a = 0, b = 0; const sides = arcs.map((x) => { const s = number(x[0] - a) + number(x[1] - b); [a, b] = x; return s; }).join("");
  const runs = arcs.map(([, , , r]) => { let s = number(r.length / 3), last = 0; for (let j = 0; j < r.length; j += 3) { s += number(name(G.names[r[j]])) + number(r[j + 1]) + number(r[j + 2] - last); last = r[j + 2]; } return s; }).join(""), beside = []; for (let j = 0; j < G.beside.length; j += 3) if ((mine(G.beside[j]) || mine(G.beside[j + 1])) === is) beside.push(G.beside[j], G.beside[j + 1], name(G.names[G.beside[j + 2]]));
  const wet = water.filter((r) => nearWater(r) === is); return { ...(is ? { ids: G.ids, towns: G.towns } : {}), own: numbers(G.ids.map((_, i) => i).filter((i) => mine(i) === is).map((i, k, l) => i - (l[k - 1] ?? 0))), names, sides, lines: pack(arcs.map((x) => points(x[2]))), runs, beside: numbers(beside), rings: numbers(wet.map((r) => r.length)), water: pack(wet.flat()), main: roads(main.filter((l) => { const b = boxOf(l); return (touches(b, city) || home(b)) === is; }), 1200) };
}
let raw = 0, small = 0; const save = (f, o) => { const s = JSON.stringify(o), z = gzipSync(s, { level: 9 }).length; writeFileSync(join(to, "map", f), s); raw += s.length; small += z; console.log(f, s.length, z); };
save("near.json", part(true)); save("far.json", part(false));
for (const f of readdirSync(from).filter((f) => /^streets-\d{5}\.json$/.test(f)).sort()) save(f, roads(long(read(join(from, f))).filter((l) => close(boxOf(l))), 300));
console.log("all", raw, small);

/* The pairs the page opens on, for the table the server writes: road boundaries of Philadelphia, named by the drawing's own code. */
globalThis.Path2D = class { moveTo() {} lineTo() {} closePath() {} };
const code = await esbuild.build({ entryPoints: [join(to, "ground.js")], bundle: true, write: false, format: "esm", plugins: [{ name: "here", setup(b) { b.onResolve({ filter: /^files:data$|shared\/page\.js$/ }, (a) => ({ path: a.path, namespace: "here" })); b.onLoad({ filter: /.*/, namespace: "here" }, (a) => ({ contents: a.path === "files:data" ? "export default { near: 'near' }" : "export const get = () => globalThis.near" })); } }] });
globalThis.near = read(join(to, "map/near.json")); const ground = await (await import(`data:text/javascript;base64,${Buffer.from(code.outputFiles[0].text).toString("base64")}`)).loadGround();
const { fair } = await import("../../drawings/boundaries/people.js"), open = ground.borders.filter((b) => b.kind === "road" && [b.ca, b.cb].includes(HOME) && fair(b)), tracts = [...new Set(open.flatMap((b) => [b.a, b.b]))].sort((a, b) => a - b);
writeFileSync(join(to, "home.json"), JSON.stringify({ tracts: tracts.map((i) => [ground.ids[i], ground.tracts[i].town]), pairs: open.map((b) => [tracts.indexOf(b.a), tracts.indexOf(b.b), b.name]) })); console.log("home.json", tracts.length, "tracts", open.length, "pairs");
