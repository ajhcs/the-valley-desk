// Two census tracts either side of a boundary. Turn the ring and the glass goes over the city to the next pair.
import { get, mount, bleed, createState, h, COUNTIES, announce, ready, fail } from "../shared/page.js";
import { key, figure } from "../shared/evidence.js";
import { corner, openSheet, closeSheet, sheetOpen, link, mend } from "../shared/corner.js";
import { MEASURES, SOURCE, METHOD, method, status, gapText, MOST, FEW, WIDE, SHORTEST, NOBODY, valid, ratesOf, read, eligible, fair, opensOn, releaseDate } from "./people.js";
import { loadGround, whole, streets, rest, inWall, under as seenUnder, gapTo, countyAt } from "./ground.js";
import { COLUMN, glassFor, layout, spacing, colors, over, share, tilt, seats, nearest, freeze, draw, fly, shade } from "./stage.js";
import { panel, follow, towards } from "./words.js";
import { KINDS, ages, nameOf, called, duo, short, one, tractNumber, figures, give, line, counts, cite, keyItems, sites, miles, towns, finder, pairs, save, kindSheet, closestTo } from "./tell.js";

const { host, app: stage } = mount("boundaries"), $ = (s) => stage.querySelector(s); stage.id = "stage";
const canvas = h("canvas", { id: "map", "aria-hidden": "true" }), pen = canvas.getContext("2d"), glass = h("div", { id: "glass" }), dial = h("div", { id: "dial", role: "slider", tabindex: "0", "aria-label": "Pairs of adjacent tracts, largest gap first", "aria-valuemin": "1", "aria-valuemax": "1", "aria-valuenow": "1" });
const jump = h("span", { id: "jump" }), turn_ = (id, label) => h("button", { type: "button", id, tabindex: "-1", "aria-label": label }), handle = h("div", { id: "handle" }, turn_("next", "Next pair"), jump, turn_("prev", "Previous pair")), places = h("div", { id: "places", role: "group", "aria-label": "Place", hidden: true });
stage.append(h("div", { id: "say" }), h("div", { id: "head" }), h("div", { id: "key" }), canvas, glass, dial, handle, places);
// by is what the ring is ranked by, empty while that is the measure and age in view. last is the pair chosen before this one, near the place a search began from.
const state = createState("boundaries", { what: "poverty", age: "all", county: "42101", border: "", by: "", kind: "", last: "", near: "", list: false, sort: "", move: "" });
const quiet = matchMedia("(prefers-reduced-motion: reduce)"), still = { get matches() { return quiet.matches || state.value.move === "jump"; } }, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mod = (i, n) => ((i % n) + n) % n, mix = (a, b, t) => a + (b - a) * t;
/** The kind of boundary on the ring; "" is any. The page opens on roads. An address from before that, which chose something and named no kind, still means any, so every new address names its kind. */
const plain = (v) => v.what === "poverty" && v.age === "all" && v.county === "42101" && !v.border && !v.by && !v.near, kindOf = (v) => (v.kind && Object.hasOwn(KINDS, v.kind) ? v.kind : v.kind !== "any" && plain(v) ? "road" : "");
{ const set = state.set; state.set = (next, o) => { const to = { ...state.value, ...next }; if (plain(to) ? to.kind === "road" : !to.kind && kindOf(state.value) === "road") next = { ...next, kind: plain(to) ? "" : "road" }; set(next, o); }; }
const countyOf = (v) => (v === "" || Object.hasOwn(COUNTIES, v) ? v : "42101"), inPlace = (c) => (c === "" ? "all nine counties" : c === "42101" ? "Philadelphia" : `${COUNTIES[c]} County`);
/** What the first part of the ground does not hold: another county, a place to start from, or a pair of tracts it has not got. */
const beyond = (v) => !ground.all && (countyOf(v.county) !== "42101" || !!v.near || [v.border, v.last].some((k) => k && !ground.byKey.has(k)));
let ground, S, dpr = 1, raf = 0, tween = null, hold = null, run = 0, held = [], clinics = [], benefits = [], places0 = null, start = null;

/* ---------- what the ring holds ---------- */
const from = host.dataset.from, asked = new Map(), worked = new Map(), once = (kept, key, make) => { if (!kept.has(key)) { const job = make(); kept.set(key, job); job.catch(() => kept.delete(key)); } return kept.get(key); };
/** One rate for each tract, in the order of the ground. One answer holds the ages the page opens on, the other the rest. */
const requestRates = (what, age) => {
  const part = opensOn(what, age) ? what : `${what}/ages`;
  return once(asked, part, () => get(`${from}/${part}`));
};
const rates = (what, age, county, kind) => {
  const roads = what === "poverty" && age === "all" && county === "42101" && kind === "road";
  return once(worked, `${what}|${age}|${roads}`, async () => {
    const { ids, ages, period } = await requestRates(what, age);
    if (period !== "2020-2024" || !ages[age]) return ground.ids.map(() => NOBODY);
    const by = ratesOf(ages[age], roads ? ids : undefined), at = new Map(ids.map((id, i) => [id, i]));
    return ground.ids.map((id) => by[at.get(id)] ?? NOBODY);
  });
};
const split = (by, what, age) => { const [w, a] = by.split("|"); return Object.hasOwn(MEASURES, w) && Object.hasOwn(MEASURES[w].ages, a) ? [w, a] : [what, age]; };
/** The ring: the largest gaps under the measure it is ranked by, read under the measure in view. The pair in hand and the one before it stay on it, wherever they rank. */
async function load(v) {
  if (beyond(v)) await whole(ground); const [what, age] = valid(v.what, v.age), county = countyOf(v.county), kind = kindOf(v), [bw, ba] = split(v.by, what, age), [all, base, total, young] = await Promise.all([rates(what, age, county, kind), rates(bw, ba, county, kind), rates(what, "all", county, kind), what === "poverty" && age === "all" ? rates("poverty", "18-24") : null]);
  const ranked = eligible(base, ground.borders, county, kind), rank = new Map(ranked.map((x) => [x.key, x.rank])), ties = new Set(ranked.filter((x) => x.tied).map((x) => x.key)), top = ranked.slice(0, MOST).map((x) => x.key), here = (k) => { const b = ground.byKey.get(k); return fair(b) && (!kind || b.kind === kind) && (!county || b.ca === county || b.cb === county); };
  const more = [...new Set([v.border, kind && ground.byKey.get(v.last)?.kind !== kind ? "" : v.last])].filter((k) => k && here(k) && !top.includes(k)).sort((a, b) => (rank.get(a) ?? 1e9) - (rank.get(b) ?? 1e9)), full = (k) => ({ ...read(all, ground.byKey.get(k)), rank: rank.get(k) ?? null, tied: ties.has(k) }), keys = [...top, ...more];
  return { key: [what, age, county, kind, bw, ba, ...keys].join("|"), what, age, county, kind, by: [bw, ba], all, total, young, leads: kind ? new Map() : new Map(Object.keys(KINDS).filter((k) => k && k !== "other").map((k) => [ranked.find((x) => x.b.kind === k)?.key, k])), list: keys.map(full), pool: () => [...ranked.map((x) => x.key), ...ground.borders.filter((b) => here(b.key) && !rank.has(b.key)).map((b) => b.key)].map(full), n: ranked.length, turn: 0, base: 0, base0: base };
}
const indexOf = (d, border) => Math.max(0, d.list.findIndex((x) => x.key === border));
const NONE = "No pairs pass the comparison rules";
const ruler = document.createElement("canvas").getContext("2d");
const text = (t, px, w = 600) => { ruler.font = `${w} ${px}px "Desk Plex", sans-serif`; return ruler.measureText(t).width; };
/** The words for one side: its neighborhood, on two lines when it is long. Its tract stands below. */
function side(i) { const t = ground.tracts[i].town, w = t.split(" "), cut = t.length > 17 ? w.reduce((n, x, k) => (w.slice(0, k + 1).join(" ").length <= Math.ceil(t.length * .62) ? k + 1 : n), 1) : w.length; return [...(cut < w.length ? [w.slice(0, cut).join(" "), w.slice(cut).join(" ")] : [t])]; }
const tractOf = (i) => `Tract ${tractNumber(ground.ids[i])}`, sizeOf = (small) => (small > 16 ? 16 : 13);
/** The size of a name: smaller where the ground is tight. */
const smallOf = (less) => (less === 2 ? 13 : less ? S.l.less[1] : S.l.small);
/** Where the glass rests over a pair. With the details open it holds both tracts whole. */
const home = (b) => rest(b, ground, { r: S.l.r, sizes: S.l.sizes, less: S.l.less[0], whole: table.isOpen, tag: S.l.tag, care: clinics, words: (i, big, less) => { const w = side(i), small = smallOf(less), low = sizeOf(small); return { num: [text("88.8", big) + text("%", big * .62, 500), big * .98], name: [Math.max(text(tractOf(i), low, 500), ...w.map((t) => text(t, small, 500))), w.length * small * 1.18 + low * 1.25] }; }, plate: (b) => text(b.name, S.l.tag) + 8, main: (b) => text(b.name, S.l.tag) + 8, water: (b) => text(b.name, 13, 500) + 8 });
const boxIn = (county) => (county ? [ground.counties.get(county).box] : [...ground.counties.values()].map((c) => c.box)).reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
const wide = (county) => { const b = boxIn(county); return { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, w: Math.max(b[2] - b[0], b[3] - b[1]) * 1.12 }; };
/** Where the city lies: under the handle, or opened out to the nine counties. It gives way to a very long wall. */
function planOf(d, open = S.open) {
  const { l } = S, p = l.plan, b = boxIn(open ? "" : d.county), most = Math.max(0, ...d.list.map((x) => x.d)); let low = l.phone ? p.top : d.round || !d.list.length ? p.top : Math.max(p.top, l.L.y + Math.sin(l.sway) * (l.r + l.gap + most * l.pt + 62) + 66);
  // Open, it takes the room of the links above it, which stand aside, and keeps below the handle.
  if (!l.phone && open && p.free) low = Math.max(l.tight ? 0 : p.free + 4, l.L.y + 80);
  const big = open, side = l.margin, box = !big ? [p.x - p.w / 2, low, p.x + p.w / 2, p.bottom] : l.phone ? [12, p.top, l.W - 12, p.bottom] : [side, low, l.L.x - l.r * (l.tight ? 1.36 : 1.1), p.bottom], [w, t] = [box[2] - box[0], box[3] - box[1]], k = Math.min(w / (b[2] - b[0]), t / (b[3] - b[1]));
  // It grows from where it stands: its left side stays on the margin and its foot on its name.
  const px = l.phone ? l.W / 2 : big ? clamp(p.x, box[0] + (k * (b[2] - b[0])) / 2, box[2] - (k * (b[2] - b[0])) / 2) : p.x;
  return { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, k, px, py: box[3] - (k * (b[3] - b[1])) / 2 };
}
const between = (a, b, e) => ({ x: mix(a.x, b.x, e), y: mix(a.y, b.y, e), k: a.k * (b.k / a.k) ** e, px: mix(a.px, b.px, e), py: mix(a.py, b.py, e) });
const at = () => nearest(S.to);

/* ---------- movement ---------- */
const ease = (t) => { let u = t; for (let i = 0; i < 6; i++) { const x = 3 * (1 - u) ** 2 * u * .3 + 3 * (1 - u) * u * u * .1 + u ** 3 - t, d = .9 * (1 - u) ** 2 - 1.2 * (1 - u) * u + .6 * (1 - u) * u - .3 * u * u + 3 * u * u; u = clamp(u - x / (Math.abs(d) < .05 ? .05 : d), 0, 1); } return 3 * (1 - u) * u * u + u ** 3; };
function move(ms, step, done) { tween = { from: performance.now(), ms: still.matches ? 0 : ms, step, done }; if (!tween.ms) { const t = tween; tween = null; t.step(1); t.done?.(); } ask(); }
const ask = () => { raf ||= requestAnimationFrame(frame); };
function frame(now) {
  raf = 0; if (tween) { const t = tween, p = clamp((now - t.from) / t.ms, 0, 1); t.step(p); if (p >= 1 && tween === t) { tween = null; t.done?.(); } } if (hold?.on && !hold.pan) chase(now);
  grip(); const tags = labels(); draw(pen, S, dpr, tags); hinting(); atlas(); area(); if (tween || hold?.on || S.fresh) ask();
}
/** Whatever else moves, the city goes to its place, open or closed, and a change under way is carried to its end. */
function carry() { const t0 = S.t, p0 = S.plan, p1 = planOf(S.to), a0 = S.atlas, a1 = S.open ? 1 : 0; return (e) => { if (t0 < 1) S.t = mix(t0, 1, e); S.plan = e === 1 ? p1 : between(p0, p1, e); S.atlas = mix(a0, a1, e); }; }
/** Goes to a place on the ring. The glass flies; the ring turns with it. */
function go(i, ms) {
  const d = S.to, n = d.list.length; if (!n) return; let gap = i - d.turn; if (d.round) gap = mod(gap + n / 2, n) - n / 2; const from = d.turn, to = Math.round(from + gap), x = d.list[mod(to, n)], goal = home(x.b), path = fly(S.cam, goal), r0 = S.rest, also = carry(); fetchStreets(x.b); say(mod(to, n));
  move(ms ?? clamp(400 + path.len * 95, 450, 780), (t) => { const e = ease(t); S.cam = path.at(e); S.rest = r0 * (goal.w / r0) ** e; d.turn = from + gap * e; also(e); }, () => { d.turn = mod(to, n); });
}
function fetchStreets(b) { for (const c of new Set([b.ca, b.cb])) streets(c, ask); }
/** A new measure, age or place: each wall on the ring goes to its new height in its own seat, and shades and shares go to their new values, while the glass goes to its border. */
function change(next, i, open) {
  S.was = open ? { step: 0, tilt: 0, seats: [], walls: [], county: next.county, jump: 0, all: next.all } : freeze(S); const n = next.list.length; Object.assign(next, spacing(S.l, n)); next.turn = next.base = i; S.to = next; S.t = 0; S.hover = ""; tell(i);
  const goal = n ? home(next.list[i].b) : wide(next.county), W = wide(next.county), start = open ? { x: mix(goal.x, W.x, .35), y: mix(goal.y, W.y, .35), w: W.w * .5 } : S.cam, path = fly(start, goal), r0 = open ? goal.w : S.rest; if (open) S.plan = planOf(next); const also = carry(); if (n) fetchStreets(next.list[i].b); say(i); none.hidden = !!n; handle.hidden = !n;
  // On arrival, once: the walls rise, and the ring turns one notch into place.
  move(open ? 1250 : clamp(440 + path.len * 95, 580, 820), (p) => { const e = ease(p); also(open ? ease(Math.min(1, p / .6)) : e); S.cam = path.at(e); S.rest = r0 * (goal.w / r0) ** e; next.turn = open && next.round ? i + 1 - ease(clamp((p - .36) / .64, 0, 1)) : i; }, () => { S.t = 1; next.turn = i; later(next); });
}
/** Works out the rest of the ring's resting places while nothing moves, so that turning it never waits. */
function later(d) { const list = [...d.list].sort((a, b) => Math.abs(d.list.indexOf(a) - at()) - Math.abs(d.list.indexOf(b) - at())), idle = window.requestIdleCallback ?? ((f) => setTimeout(f, 30)); const next = () => { if (S.to !== d || !list.length) return; if (!tween && !hold) home(list.shift().b); idle(next, { timeout: 300 }); }; idle(next, { timeout: 300 }); }

/* ---------- a hand on the ring, or on the ground under the glass ---------- */
const soft = (f) => f * f * f * (f * (f * 6 - 15) + 10); // it rests at each border before it lets go
const hops = new Map(), pairAt = (d) => { const n = d.list.length, i = Math.floor(d.turn), of = (k) => d.list[d.round ? mod(k, n) : clamp(k, 0, n - 1)]; return [of(i), of(i + 1), d.turn - i]; };
function chase(now) {
  const d = S.to, dt = Math.min(50, now - (hold.t ?? now)); hold.t = now; const [A, B, f] = pairAt(d), k = `${A.key}>${B.key}|${Math.round(S.l.r)}|${table.isOpen}`; if (!hops.has(k)) hops.set(k, fly(home(A.b), home(B.b)));
  const e0 = soft(f), goal = hops.get(k).at(e0), speed = Math.abs(hold.v ?? 0) * 1000, e = still.matches ? 1 : 1 - Math.exp(-dt / 70), rise = Math.min(wide(d.county).w * .4, goal.w * (1 + Math.max(0, speed - 3) * .35)); S.rest = home(A.b).w * (home(B.b).w / home(A.b).w) ** e0;
  S.cam = { x: mix(S.cam.x, goal.x, e), y: mix(S.cam.y, goal.y, e), w: S.cam.w * (Math.max(goal.w, rise) / S.cam.w) ** e }; hold.v = (hold.v ?? 0) * Math.exp(-dt / 120); fetchStreets(d.list[at()].b); say(at());
}
const spot = (e) => { const b = stage.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, dx = x - S.l.L.x, dy = y - S.l.L.y; return { x, y, r: Math.hypot(dx, dy), a: Math.atan2(dy, dx) }; };
const turnBy = (a) => Math.atan2(Math.sin(a), Math.cos(a)), reach = () => S.l.r + S.l.gap + 46 * S.l.pt + 24;
const onPlan = (p) => [(p.x - S.plan.px) / S.plan.k + S.plan.x, (p.y - S.plan.py) / S.plan.k + S.plan.y];
const closest = (list, x, y, within) => { let best = null; const now = at(); list.forEach((d, i) => { if (i === now) return; const b = d.b.box, m = best?.g ?? within; if (x < b[0] - m || x > b[2] + m || y < b[1] - m || y > b[3] + m) return; const g = gapTo(d.b, x, y); if (g < m) best = { i, g }; }); return best; };
/** What is under a pointer: a county on the open map, a wall in the glass, a bar on the ring, or a border on the city. */
function under(p, touch) {
  const { l, to: d } = S, n = d.list.length; if (S.open) { const c = countyAt(ground, ...onPlan(p)); if (c && p.y > S.plan.py - 1e3 && (l.phone ? p.y > l.plan.top - 8 : p.x < l.L.x - l.r)) return { county: c }; } if (!n) return null; const near = touch ? 22 : 12;
  if (p.r <= l.r - 3) { const k = (2 * l.r) / S.cam.w, X = S.cam.x + (p.x - l.L.x) / k, Y = S.cam.y + (p.y - l.L.y) / k, c = S.cam.w < 70 ? clinics.find((q) => Math.hypot(q.x - X, q.y - Y) * k < (touch ? 20 : 12)) : null; if (c) return { from: "glass", i: -1, clinic: c }; const hit = closest(d.list, S.cam.x + (p.x - l.L.x) / k, S.cam.y + (p.y - l.L.y) / k, near / k); return hit ? { i: hit.i, from: "glass" } : { from: "glass", i: -1 }; }
  // On the city any point leads to a pair: one of the ring's if it is close, otherwise the nearest eligible one, whatever its rank.
  const city = () => { const at = onPlan(p), hit = closest(d.list, ...at, (touch ? 24 : 12) / S.plan.k); if (hit) return { i: hit.i, from: "city" }; if (l.phone && p.y < l.plan.top) return null; if (p.r < reach() || !countyAt(ground, ...at) || (d.county && countyAt(ground, ...at) !== d.county)) return null; const far = nearestPair(at); return far && { i: -1, key: far, from: "city" }; };
  if (p.r < reach() && (!l.phone || (p.y > l.L.y && p.y < l.plan.top))) { const j = Math.round((turnBy(p.a - l.hand - tilt(S)) / d.step) * l.way + d.turn), k = d.round ? mod(j, n) : j, x = d.list[k]; if (x && p.r < l.r + l.gap + x.d * l.pt + (touch ? 26 : 16)) return { i: k, from: "ring" }; return city() ?? { i: -1, from: "ring" }; }
  return city();
}
let pool = { of: null, all: [] }; const everyPair = () => { if (pool.of !== S.to) pool = { of: S.to, all: S.to.pool() }; return pool.all; };
const nearestPair = ([x, y]) => { let best = null; for (const e of everyPair()) { if (!e.rank) continue; const b = e.b.box, m = best?.g ?? Infinity; if (x < b[0] - m || x > b[2] + m || y < b[1] - m || y > b[3] + m) continue; const g = gapTo(e.b, x, y); if (g < m) best = { key: e.key, g }; } return best?.key ?? null; };
/** Chooses a pair by its place on the ring, or by its key. The one it takes over from is kept. */
const pick = (i, how) => pickKey(S.to.list[i]?.key, how), inHand = () => S.to.list[at0()]?.key ?? "", at0 = () => indexOf(S.to, state.value.border);
function pickKey(k, how) { const d = S.to; if (!k) return; const was = inHand(), key = k === d.list[0]?.key ? "" : k; if (k === was) { if (state.value.border === key || state.value.border === k) go(at0()); return; } state.set({ border: key, ...(how?.replace ? {} : { last: was }) }, how); }
stage.addEventListener("pointerdown", (e) => {
  if (e.button || hold || !S?.to) return; const onHandle = e.target.closest("#handle"), touch = e.pointerType !== "mouse"; if (!onHandle && e.target.closest("button, a, input, #say, #head, #key, .b-find")) return; const p = spot(e), { l } = S, hit = under(p, touch);
  if (S.open && !hit?.county) { fold(); if (!hit) return; } if (!S.to.list.length && !hit?.county) return; if (hit?.county) { hold = { id: e.pointerId, p, hit, far: 0 }; return; }
  const pan = !onHandle && p.r <= l.r - 3, zone = !pan && (onHandle || (p.r < reach() && (!l.phone || p.y > l.L.y))); if (!pan && !zone && !hit) return;
  hold = { id: e.pointerId, p, last: p, zone, pan, far: 0, sum: 0, hit: onHandle ? null : hit, stamp: e.timeStamp, v: 0 };
});
stage.addEventListener("pointermove", (e) => {
  if (!S?.to) return; const p = spot(e);
  if (!hold) { if (e.pointerType !== "mouse") return; const u = e.target.closest("button, input, #handle, #say, #head, #key") ? null : under(p), key = u?.i >= 0 ? S.to.list[u.i].key : u?.key ?? "", c = u?.county ?? null, near = u?.clinic ?? null; if (near !== (S.clinic ?? null)) { S.clinic = near; ask(); } if (e.target.closest("#area")) peekAt(true); else peekAt(S.peek && !!(c || e.target.closest("#places"))); stage.dataset.hand = c || key || near ? "point" : u || e.target.closest("#handle") ? "open" : ""; S.mouse = u && { ...p, from: u.from }; if (key !== S.hover || c !== S.point || ((key || near) && u.from !== "ring")) { if (key !== S.hover) table.point(key || null); S.hover = key; S.point = c; ask(); } return; }
  if (e.pointerId !== hold.id) return; hold.far = Math.max(hold.far, Math.hypot(p.x - hold.p.x, p.y - hold.p.y)); if (!(hold.zone || hold.pan)) return; const d = S.to, n = d.list.length;
  if (!hold.on) { if (hold.far < 5) return; stage.setPointerCapture(e.pointerId); hold.on = true; if (tween) { tween = null; S.t = 1; S.plan = planOf(d); S.atlas = S.open ? 1 : 0; } hold.turn = d.turn; hold.last = p; hold.cam = S.cam; hold.from = p; S.hover = ""; stage.dataset.hand = "held"; }
  if (hold.pan) { const k = (2 * S.l.r) / hold.cam.w; S.cam = { ...hold.cam, x: hold.cam.x - (p.x - hold.from.x) / k, y: hold.cam.y - (p.y - hold.from.y) / k }; return ask(); }
  // The ring goes with the hand. In a fan it is the handle that does.
  const step = (turnBy(p.a - hold.last.a) / d.step) * S.l.way * (d.round ? -1 : 1), dt = Math.max(1, e.timeStamp - hold.stamp); hold.sum += step; hold.v = mix(hold.v, step / dt, Math.min(1, dt / 40)); hold.last = p; hold.stamp = e.timeStamp; let t = hold.turn + hold.sum; if (!d.round) t = clamp(t, 0, n - 1); d.turn = t; ask();
});
function drop(e) {
  if (!hold || e.pointerId !== hold.id) return; const was = hold; hold = null; stage.dataset.hand = ""; const d = S.to, n = d.list.length;
  if (!was.on) { if (e.type === "pointerup" && was.far < 8 && was.hit) { if (was.hit.county) choose({ county: was.hit.county }); else if (was.hit.clinic) { S.clinic = was.hit.clinic; S.mouse = { ...was.p, from: "glass" }; S.hover = ""; ask(); } else if (was.hit.key) pickKey(was.hit.key); else if (was.hit.i >= 0) pick(was.hit.i); } return; }
  if (e.type === "pointercancel") return go(at0()); // the finger was scrolling the page after all
  if (was.pan) return was.cam && settle(was, spot(e));
  const idle = e.timeStamp - was.stamp > 80, throwBy = idle || still.matches ? 0 : clamp(was.v * 170, -6, 6); let i = Math.round(d.turn + throwBy); if (!d.round) i = clamp(i, 0, n - 1); if (d.round) d.turn = d.turn - Math.floor(d.turn / n) * n; pick(mod(i, n));
}
/** Ground pulled under the glass: it goes on to the next border that lies that way, or falls back. */
function settle(was, p) {
  const vx = was.from.x - p.x, vy = was.from.y - p.y, pull = Math.hypot(vx, vy), now = at(), a = home(S.to.list[now].b); let best = null;
  if (pull > S.l.r * .16) S.to.list.forEach((x, i) => { if (i === now) return; const b = home(x.b), dx = b.x - a.x, dy = b.y - a.y, far = Math.hypot(dx, dy) || 1e-6, cos = (dx * vx + dy * vy) / far / pull; if (cos < .5) return; const cost = far / cos ** 2; if (!best || cost < best.cost) best = { i, cost }; }); pick(best?.i ?? now);
}
stage.addEventListener("pointerup", drop); stage.addEventListener("pointercancel", drop); stage.addEventListener("pointerleave", () => { if (S?.to && !hold) { peekAt(false); if (S.hover || S.point || S.clinic) { S.hover = ""; S.point = S.clinic = null; table.point(null); ask(); } } });
let wheel = 0, wheelAt = 0;
// Over the handle the wheel goes from pair to pair. Everywhere else it scrolls the page, and a page on the move is not stopped by the handle passing under the pointer.
let moved = 0; addEventListener("scroll", () => { moved = performance.now(); }, { passive: true });
handle.addEventListener("wheel", (e) => { if (e.ctrlKey || !S?.to?.list.length || performance.now() - moved < 300) return; e.preventDefault(); wheel += e.deltaY || e.deltaX; if (Math.abs(wheel) < 40) return; const s = Math.sign(wheel); wheel = 0; const fresh = e.timeStamp - wheelAt > 700; wheelAt = e.timeStamp; step(s, !fresh); }, { passive: false });
/** One border on or back. A run of quick steps is one choice, so Back undoes all of it. */
function step(by, more) { const d = S.to, n = d.list.length; if (!n) return; let i = indexOf(d, state.value.border) + by; i = d.round ? mod(i, n) : clamp(i, 0, n - 1); pick(i, { replace: !!more }); }
dial.addEventListener("keydown", (e) => { const n = S.to.list.length; if (!n) return; const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageDown: 5, PageUp: -5 }[e.key]; if (by) { e.preventDefault(); step(by, e.repeat); } else if (e.key === "Home" || e.key === "End") { e.preventDefault(); pick(e.key === "Home" ? 0 : n - 1); } });
$("#next").addEventListener("click", () => step(1)); $("#prev").addEventListener("click", () => step(-1));

/* ---------- words on the ground and on the handle ---------- */
function say(i) {
  const d = S.to, x = d.list[i]; if (S.said === `${d.key}|${i}`) return; S.said = `${d.key}|${i}`; dial.setAttribute("aria-valuemax", Math.max(1, d.list.length)); dial.setAttribute("aria-valuenow", Math.max(1, i + 1)); dial.setAttribute("aria-disabled", String(!x)); for (const [id, end] of [["#prev", 0], ["#next", d.list.length - 1]]) $(id).setAttribute("aria-disabled", String(!d.round && i === end));
  if (x) grasp(x);
  dial.setAttribute("aria-valuetext", x ? `${nameOf(x.b)}, ${x.rank ? `${x.tied ? "tied at " : ""}rank ${x.rank} of ${d.n}${byOther(d) ? ` ${rankedBy(d)}` : ""}` : "not ranked"}: ${line(x, ground, d).text}` : NONE);
}
const none = h("div", { class: "b-none", hidden: true }), shown = new Map(), hint = h("div", { class: "b-hover", hidden: true }); glass.append(none); stage.append(hint);
function label(b) {
  const lead = (i) => { const v = home(b), q = v.lead?.[i]; if (!q) return null; const u = (2 * S.l.r) / v.w, x = (q[0] - v.at[i][0]) * u, y = (q[1] - v.at[i][1]) * u; return h("span", { class: "b-lead", style: { width: `${Math.hypot(x, y)}px`, rotate: `${Math.atan2(y, x)}rad` } }); };
  const make = (i) => { const num = h("span", { class: "b-num" }); return { i, num, node: h("div", { class: `b-side${home(b).tight ? " b-tight" : ""}` }, lead(i), h("div", { style: { "font-size": `${smallOf(home(b).less)}px` } }, num, side(i).map((t) => h("span", { class: "b-town" }, t)), h("span", { class: "b-tractno", style: { "font-size": `${sizeOf(smallOf(home(b).less))}px` } }, tractOf(i)))) }; };
  const L = { b, r: S.l.r + (table.isOpen ? .5 : 0), sides: [make(b.a), make(b.b)], plate: b.name && home(b).plate ? h("div", { class: "b-plate" }, h("span", { style: { "font-size": `${S.l.tag}px` } }, b.name)) : null, creek: home(b).creek ? h("div", { class: "b-plate b-creek" }, h("span", {}, home(b).creek.name)) : null }; glass.append(...[L.creek, L.plate].filter(Boolean), ...L.sides.map((s) => s.node)); return L;
}
/** The words belong to the ground: they shrink and pass with it, and grow as the glass comes down. */
function labels() {
  const { l, cam, to } = S, k = (2 * l.r) / cam.w, now = to.list[at0()], want = new Map(), tags = [];
  if (now) want.set(now.b, 1);
  for (const [b, near] of want) {
    const R = home(b), s = Math.min(1.1, R.w / cam.w), dx = (R.x - cam.x) * k, dy = (R.y - cam.y) * k; let L = shown.get(b.key); if (s < .3 || Math.hypot(dx, dy) > l.r * 2.2) { if (L) L.off = true; continue; } if (!L || L.r !== l.r + (table.isOpen ? .5 : 0)) { if (L) wipe(L); L = label(b); shown.set(b.key, L); } L.off = false; const show = clamp((s - .3) / .45, 0, 1) * near, on = b === now?.b;
    for (const c of L.sides) {
      const [x, y] = R.at[c.i], p = to.all[c.i].p, ok = to.all[c.i].ok, word = ok ? one(p) : p === null ? "No data" : "Uncertain"; if (c.word !== word) { c.word = word; c.num.replaceChildren(word, ok ? h("i", {}, "%") : ""); } c.num.style.fontSize = `${ok ? R.big : Math.min(R.big, 22)}px`; c.node.style.transform = `translate(${l.r + (x - cam.x) * k}px, ${l.r + (y - cam.y) * k}px) scale(${s})`; c.node.style.opacity = show; c.node.style.color = ok && !R.tight ? over(p) : "var(--text)";
      c.node.id = on ? (now.hi === c.i ? "high" : "low") : ""; tags.push({ x, y, w: R.box[c.i][0] + (R.cross[c.i] ? 1 : 5) / k, h: R.box[c.i][1] + (R.cross[c.i] ? 0 : 3) / k, on: c.i, show, cross: R.cross[c.i] });
    }
    if (L.creek) { const P = R.creek, u = (2 * l.r) / R.w; L.creek.style.transform = `translate(${l.r + (P.x - cam.x) * k}px, ${l.r + (P.y - cam.y) * k}px) scale(${s}) rotate(${P.a}rad)`; L.creek.style.opacity = show; L.creek.style.color = P.on < 0 || !to.all[P.on].ok ? "var(--text)" : over(share(S, P.on)); tags.push({ x: P.x, y: P.y, a: P.a, w: (text(P.name, 13, 500) / 2 + 3) / u, h: 8 / u, on: P.on, show, cross: P.over }); }
    if (L.plate) {
      const u = (2 * l.r) / R.w, half = (text(b.name, l.tag) / 2 + 5) / u, thick = Math.max(0, ((to.list.find((x) => x.b === b)?.d ?? 0) * l.wall) / 2 - l.r * .036) / u; let P = R.plate, px = P.x + (P.nx ?? 0) * thick, py = P.y + (P.ny ?? 0) * thick;
      // A very thick wall pushes its name out. Where that would run into a share, the name goes into the wall, which then has room for it.
      if (thick && P.on !== null && [-1, -.75, -.5, -.25, 0, .25, .5, .75, 1].some((e) => [-1, 0, 1].some((f) => { const x = px + Math.cos(P.a) * e * half - Math.sin(P.a) * f * l.tag * .5 / u, y = py + Math.sin(P.a) * e * half + Math.cos(P.a) * f * l.tag * .5 / u; return [b.a, b.b].some((i) => Math.abs(x - R.at[i][0]) < R.box[i][0] + 2 / u && Math.abs(y - R.at[i][1]) < R.box[i][1] + 2 / u); }))) { P = inWall(b, half); px = P.x; py = P.y; } const broken = P.on === null; L.plate.style.transform = `translate(${l.r + (px - cam.x) * k}px, ${l.r + (py - cam.y) * k}px) scale(${s}) rotate(${P.a}rad)`; L.plate.style.opacity = show; L.plate.classList.toggle("b-break", broken); L.plate.classList.toggle("b-sign", broken && !(to.list.find((x) => x.b === b)?.sure > 0)); L.plate.id = on ? "street" : ""; L.plate.style.color = broken ? "" : P.on < 0 || !to.all[P.on].ok ? "var(--text)" : over(share(S, P.on)); if (!broken) tags.push({ x: px, y: py, a: P.a, w: half, h: (l.tag * .56) / ((2 * l.r) / R.w), on: P.on, show, cross: P.over });
    }
  }
  for (const [key, L] of shown) if (L.off || !want.has(L.b)) { wipe(L); shown.delete(key); } return tags;
}
const wipe = (L) => { L.sides.forEach((s) => s.node.remove()); L.plate?.remove(); L.creek?.remove(); };
/** The handle stands at the end of the chosen wall and says how high it is. It leans with the ring and falls into place at each border. */
function grip() {
  const { l, to, t, was } = S; if (!to.list.length) { S.thread = null; return; } const [A, B, f] = pairAt(to), high = mix(A.d, B.d, soft(f)), d = t < 1 ? mix(was.jump, high, t) : high, off = to.turn - Math.round(to.turn), a = l.hand + tilt(S) - (Math.sin(off * 2 * Math.PI) / (2 * Math.PI)) * to.step * l.way * (to.round ? 1 : 0); S.jump = d;
  grasp(to.list[at0()]); const c = Math.cos(a), s = Math.sin(a), hw = l.phone ? 120 : 64, hh = l.phone ? (byOther(to) ? 47 : 38) : 64, out = l.r + l.gap + d * l.pt, push = Math.min(hw / Math.abs(c || 1e-6), hh / Math.abs(s || 1e-6)), x = clamp(l.L.x + c * (out + push), l.phone || l.tight ? hw + 6 : l.said + 16 + hw, l.W - hw - 6), tip = l.L.y + s * out; let y = l.L.y + s * (out + push);
  // A very long wall runs on behind the handle, which stops short of the words.
  // On a phone the handle hangs by the thread, below whichever walls stand beside the chosen one.
  if (l.phone) { let low = tip + 7; for (const q of seats(S)) { const b = l.hand + q.a, r = l.r + l.gap + q.d * l.pt; if (Math.sin(b) > 0) low = Math.max(low, mix(tip + 7, l.L.y + Math.sin(b) * r + 24, clamp((hw + 22 - Math.abs(l.L.x + Math.cos(b) * r - x)) / 16, 0, 1))); } y = low + hh; }
  S.grasp = { x, y, hw, hh }; handle.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`; 
  const zx = S.plan.px + (S.cam.x - S.plan.x) * S.plan.k - x, zy = S.plan.py + (S.cam.y - S.plan.y) * S.plan.k - y, e = Math.min(hw / Math.abs(zx || 1e-6), hh / Math.abs(zy || 1e-6)); S.thread = e < 1 && !l.phone ? { x: x + zx * e, y: y + zy * e } : null; S.stem = l.phone ? { x: l.L.x + c * out, y: tip, to: y - hh } : null;
}
/** The handle: the pair's place in the order, its gap and the margin of the gap. */
const seat = h("span", { id: "rank" }), high = h("b", {}), more = h("i", {}), unit = h("small", {}, "percentage points"); jump.append(high, " ", more); jump.after(unit); jump.before(seat);
function grasp(x) {
  const none = x.gap === null, put = (n, t) => { if (n.textContent !== t) n.textContent = t; }; const by = byOther(S.to) ? ` ${rankedBy(S.to)}` : ""; put(seat, x.rank ? `${x.tied ? "Tied at rank" : "Rank"} ${figure(x.rank)}${by}` : `Not ranked${by}`); seat.classList.toggle("b-long", !!by); handle.classList.toggle("b-tall", !!by); handle.classList.toggle("b-withheld", none);
  put(high, gapText(x));
  put(more, none ? "" : give(x.m));
  put(unit, none ? "" : x.gap === 0 ? "equal estimates" : x.test === "within" ? "within margin · pts" : "percentage points");
}
/** The two neighborhoods on either side of the wall under the pointer. */
function hinting() {
  const { l, to } = S, i = S.hover ? to.list.findIndex((x) => x.key === S.hover) : -1, x = to.list[i] ?? (S.hover ? everyPair().find((e) => e.key === S.hover) : null), c = x ? null : S.clinic, id = x ? S.hover : c?.id ?? ""; hint.hidden = !(x || c) || (x && i === at()) || !!tween || !!hold || !S.mouse; if (hint.hidden) return;
  if (hint.dataset.key !== `${to.key}${id}`) {
    hint.dataset.key = `${to.key}${id}`; const b = to.list[at()]?.b;
    hint.replaceChildren(...(x ? [h("b", {}, called(ground, x.hi)), h("b", {}, called(ground, x.lo)), h("span", {}, `${x.rank ? `${x.tied ? "Tied at rank" : "Rank"} ${figure(x.rank)}, ` : ""}${x.gap === null ? status(x) : figures(x).apart}`)] : [h("b", {}, c.name), h("span", {}, `${figure(miles(b, c), "miles", 1)} from the boundary`)]));
  }
  let X, Y; if (S.mouse.from === "ring" && i >= 0) { let g = i - to.turn; if (to.round) g = mod(g + to.list.length / 2, to.list.length) - to.list.length / 2; const a = l.hand + tilt(S) + g * to.step * l.way, r = l.r + l.gap + x.d * l.pt + 12, c = Math.cos(a), s = Math.sin(a); X = l.L.x + c * r + ((c - 1) * hint.offsetWidth) / 2; Y = l.L.y + s * r + ((s - 1) * hint.offsetHeight) / 2; if (X < 8 || X + hint.offsetWidth > l.W - 8) Y = l.L.y + s * (r - 12) - hint.offsetHeight - l.bar - 4; } else { X = S.mouse.x - hint.offsetWidth / 2; Y = S.mouse.y - hint.offsetHeight - 16; }
  // Never over the title or the answer.
  const words = !l.phone && [$("#title"), $("#say")].map((n) => [n.offsetLeft + n.offsetWidth, n.offsetTop + n.offsetHeight]).find(([x, y]) => X < x + 12 && Y < y); if (words) X = words[0] + 12;
  hint.style.transform = `translate(${clamp(X, l.phone ? 8 : l.margin, l.W - hint.offsetWidth - 8)}px, ${clamp(Y, 8, l.H - hint.offsetHeight - 8)}px)`;
}

/* ---------- the title and its two words ---------- */
const cap = (what, age) => MEASURES[what].name + (age === "all" ? "" : `, ${ages(what, age)}`);
const word = (id, open) => h("button", { type: "button", id, class: "k-word", "aria-expanded": "false", onclick: open }), whatWord = word("what", openWhat), whereWord = word("where", () => (S.open ? fold() : unfold()));
function title(v) {
  const [what, age] = valid(v.what, v.age), c = countyOf(v.county), focus = document.activeElement, name = cap(what, age), long = age !== "all";
  whatWord.replaceChildren(name); whereWord.replaceChildren(...(c && c !== "42101" ? [`${COUNTIES[c]} County`] : [inPlace(c)]));
  $("#title").replaceChildren(h("span", {}, whatWord, long ? ", " : " ", long ? null : "across "), h("span", {}, long ? "across a tract boundary " : "a tract boundary "), h("span", {}, "in ", whereWord)); if (focus === whatWord || focus === whereWord) focus.focus({ focusVisible: false });
  document.title = `${name}${long ? "," : ""} across a tract boundary in ${inPlace(c)} · The Valley Desk`;
}
/** One choice changes one thing. Another measure or age keeps the ring as it was ranked and the pair in hand. Another place is ranked by the measure in view. Another place or kind of boundary keeps the pair if it is there, and if it is not, keeps the way back to it. */
function choose(patch) {
  const v = { ...state.value, ...patch }, d = S.to, [what, age] = valid(v.what, v.age), k = inHand(); if (what === d.what && age === d.age && countyOf(v.county) === d.county && kindOf(v) === d.kind) return fold();
  const by = countyOf(v.county) !== d.county || d.by.join("|") === `${what}|${age}` ? "" : d.by.join("|"), b = ground.byKey.get(k), c = countyOf(v.county), there = b && (!c || b.ca === c || b.cb === c), kind = kindOf(v), moved = c !== d.county || kind !== d.kind, stays = there && !(moved && kind && b.kind !== kind); state.set({ ...patch, by, border: stays ? k : "", ...(stays ? {} : { last: k }), ...("county" in patch && !("near" in patch) ? { near: "" } : {}) });
}
/** Ranks the ring by the measure and age in view. The pair stays in hand. */
const rankNow = () => { const k = inHand(); state.set({ by: "", border: k }); };
/** This pair under every age of a measure. */
const pairIn = async (what) => { const b = ground.byKey.get(inHand()); return b ? Object.fromEntries(await Promise.all(Object.keys(MEASURES[what].ages).map(async (a) => [a, read(await rates(what, a, S.to.county, S.to.kind), b)]))) : {}; };
function openWhat() { fold(); const [what, age] = valid(state.value.what, state.value.age), x = S.to.list[at0()]; panel(whatWord, { measures: MEASURES, now: { what, age }, pair: x ? short(ground, x) : "", first: x?.hi, below: S.l.phone || innerHeight - said.el.getBoundingClientRect().bottom < 450 ? null : said.el, walls: pairIn, pick: (w, a) => choose({ what: w, age: a }), clear: S.l.phone || handle.hidden ? Infinity : S.l.tight ? S.l.L.x - S.l.r - 90 : S.grasp.x - S.grasp.hw }); }

/* ---------- the city opens out to the nine counties, and is the choice of place ---------- */
const SPOT = { 42017: [-75.11, 40.36], 42029: [-75.76, 39.96], 42045: [-75.44, 39.912], 42091: [-75.38, 40.215], 42101: [-75.09, 40.02], 34005: [-74.68, 39.87], 34007: [-74.93, 39.79], 34015: [-75.14, 39.7], 34021: [-74.7, 40.285] };
const placed = Object.entries(COUNTIES).map(([c, name]) => ({ c, at: [(SPOT[c][0] + 75) * Math.cos((40 * Math.PI) / 180) * 1000, -(SPOT[c][1] - 40) * 1000], node: h("button", { type: "button", class: "b-c", "data-id": c, onclick: () => choose({ county: c }), onpointerenter: () => { S.point = c; ask(); }, onpointerleave: () => { S.point = null; ask(); } }, name) }));
const every = h("button", { type: "button", "data-id": "", class: "b-c b-every", onclick: () => choose({ county: "" }) }, "All nine counties"); const seek = finder({ places: () => places0 ?? [], pick: begin }); places.append(seek.el, ...placed.map((p) => p.node), every);
/** Everything a search can start from. The hospitals are fetched when first needed. */
let naming = null; const gather = () => (naming ??= Promise.all([get(`${from}/hospitals`), whole(ground)]).then(([{ hospitals }]) => (places0 = [...towns(ground), ...sites(hospitals).map((r) => ({ ...r, what: "Hospital" })), ...clinics.map((r) => ({ ...r, what: "Health center" })), ...benefits.map((r) => ({ ...r, what: "Benefits office" }))])).catch((e) => { naming = null; throw e; }));
/** Starts from a place: the nearest eligible pair is taken in hand, and the list is ordered by distance. */
async function begin(p) { const c = p.county && S.to.county && p.county !== S.to.county ? p.county : S.to.county, d = await load({ ...state.value, county: c, border: "", last: "", ...(c !== S.to.county ? { by: "" } : {}) }), best = d.pool().filter((x) => x.rank).map((x) => ({ x, g: miles(x.b, p) })).sort((a, b) => a.g - b.g)[0]; seek.clear(); state.set({ county: c, near: p.id, border: best?.x.key ?? "", last: inHand(), by: c !== S.to.county || d.by.join("|") === `${d.what}|${d.age}` ? "" : d.by.join("|"), sort: "" }); }
/* The city's own button. While a hand or the focus is on it the map draws out to the nine counties, named, with the pair circled. Pressed, the map stays open. */
const areaWord = h("button", { type: "button", id: "area", class: "k-word", "aria-expanded": "false", onclick: () => (S.open && !S.peek ? fold() : unfold()) }, "Choose area"); stage.append(areaWord); let peeking = 0, wanted = false, resting = false;
function peekAt(yes, now) { yes = !!yes; if (!S?.to || S.l.phone || yes === wanted) return; wanted = yes; clearTimeout(peeking); peeking = setTimeout(() => { if (yes) { if (!S.open && !hold) unfold(true); } else if (S.peek && document.activeElement !== areaWord) fold(); }, now ? 0 : yes ? 140 : 360); }
areaWord.addEventListener("focus", () => { if (!resting) peekAt(true, true); }); areaWord.addEventListener("blur", (e) => { if (S.peek && !places.contains(e.relatedTarget)) { wanted = true; peekAt(false); } });
/** Focus goes back to what opened the map, without opening it again. */
const backTo = (n, o) => { resting = true; n.focus(o); resting = false; };
function area() { areaWord.style.transform = S.l.phone ? `translate(${S.l.margin}px, ${S.l.plan.bottom + 14}px)` : `translate(${S.l.margin}px, ${S.l.plan.bottom + 12}px)`; }
let opener = whereWord;
/** A press anywhere off the open map closes it. */
addEventListener("pointerdown", (e) => { if (!S?.open || S.peek || e.target.closest?.("#places, #area, #where")) return; const b = stage.getBoundingClientRect(), p = S.l.plan, x = e.clientX - b.left, y = e.clientY - b.top; if (y > p.top - 90 && y < p.bottom + 20 && (S.l.phone || x < S.l.L.x - S.l.r)) return; fold(); });
let coming = 0;
async function unfold(peek = false) {
  if (!ground.all) { // the other counties come with the first look at them
    const mine = peek === true ? 0 : ++coming, by = peek ? areaWord : document.activeElement === areaWord ? areaWord : whereWord; by.setAttribute("aria-busy", "true"); let failed = false; await whole(ground).catch(() => { failed = true; }); by.removeAttribute("aria-busy");
    areaWord.replaceChildren(failed ? "Counties did not load. Try again" : "Choose area"); if (failed) announce("The other counties did not load"); if (failed || (peek === true ? !wanted || S.open : mine !== coming)) return; // a press counts even where a passing look began first
  }
  if (!peek) closeSheet(); if (!S.open) opener = peek || document.activeElement === areaWord ? areaWord : whereWord; const was = S.open; S.open = true; S.peek = peek === true; stage.classList.toggle("b-peek", S.peek); places.hidden = false; if (!S.peek) { gather().catch(() => {}); for (const n of [whereWord, areaWord]) n.setAttribute("aria-expanded", "true"); }
  for (const n of places.querySelectorAll(".b-c")) n.setAttribute("aria-pressed", String(n.dataset.id === S.to.county)); if (!was) { if (tween && S.to.list.length) go(at0()); else { const also = carry(); move(560, (t) => also(ease(t))); } } if (S.peek) return;
  const key = document.activeElement?.matches?.(":focus-visible"); (matchMedia("(pointer: fine)").matches && !S.l.phone ? seek.input : places.querySelector('[aria-pressed="true"]')).focus({ focusVisible: key, preventScroll: true }); const y = S.l.phone ? top_() + S.l.plan.top - 70 : scrollY + Math.min(0, stage.getBoundingClientRect().top + S.l.plan.top - 12) + Math.max(0, stage.getBoundingClientRect().top + S.l.plan.bottom + 60 - innerHeight); if (y !== scrollY) scrollTo({ top: y, behavior: still.matches ? "instant" : "smooth" });
}
function fold(quiet) { if (!S.open) return; S.open = S.peek = false; S.point = null; stage.classList.remove("b-peek"); seek.clear(); whereWord.setAttribute("aria-expanded", "false"); areaWord.setAttribute("aria-expanded", "false"); if (places.contains(document.activeElement)) backTo(opener, { focusVisible: false, preventScroll: true }); if (quiet) return; const cam = S.cam, d = S.to, x = d.list[at()]; if (x && tween) return go(at()); const also = carry(); S.cam = cam; move(460, (t) => also(ease(t))); }
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && S?.open) { e.preventDefault(); const peek = S.peek; fold(); if (!peek) backTo(opener, { preventScroll: true }); } });
places.addEventListener("keydown", (e) => { if (e.target !== seek.input && towards(e.key, [seek.input, ...places.querySelectorAll(".b-c")])) e.preventDefault(); });
/** The county names ride on the map as it opens. */
function atlas() { places.hidden = !S.open && S.atlas < .02; stage.classList.toggle("b-atlas", S.atlas > .02); if (S.atlas < .02) { places.style.opacity = 0; return; } places.style.opacity = clamp(S.atlas * 3 - 2, 0, 1); const p = S.plan; const ring = [p.px + (S.cam.x - p.x) * p.k, p.py + (S.cam.y - p.y) * p.k], r = Math.max(10, (S.cam.w / 2) * p.k);
  // A name gives way to the circle that marks the pair.
  for (const { at: [x, y], node } of placed) { const X = p.px + (x - p.x) * p.k; let Y = p.py + (y - p.y) * p.k; if (S.to.list.length && Math.abs(ring[0] - X) < node.offsetWidth / 2 + r - 6 && Math.abs(ring[1] - Y) < r + 10) Y = [-1, 1].map((s) => ring[1] + s * (r + 13)).map((v) => ({ v, n: placed.filter((q) => q.node !== node && Math.abs(p.px + (q.at[0] - p.x) * p.k - X) < (q.node.offsetWidth + node.offsetWidth) / 2 - 12 && Math.abs(p.py + (q.at[1] - p.y) * p.k - v) < 19).length })).sort((a, b) => a.n - b.n)[0].v; node.style.transform = `translate(${X}px, ${Y}px) translate(-50%, -50%)`; } const b = boxIn(""); every.style.transform = `translate(${Math.max(p.px + (b[0] - p.x) * p.k, S.l.phone ? 12 : S.l.margin) - 8}px, ${p.py + (b[1] - p.y) * p.k + 2}px)`; const beside = areaWord.offsetWidth + S.l.margin + 26; seek.el.style.width = S.l.phone ? "" : "240px"; seek.el.style.transform = S.l.phone ? `translate(${S.l.margin}px, ${S.l.plan.top - 60}px)` : `translate(${beside}px, ${S.l.plan.bottom + 4}px)`; }

/* ---------- source, download, reset ---------- */
const tableOf = (s) => s.citation.match(/[BC]\d{5}/)[0], long_ = (d) => new Date(d).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", ...(d.length > 7 && { day: "numeric" }) }), asOf = (id) => releaseDate(held, id);
const phrase = ([w, a], [x] = []) => (w === x ? MEASURES[w].ages[a].replace(/^All/, "all") : `${MEASURES[w].name.toLowerCase()}, ${ages(w, a)}`);
function source() {
  const s = held.find((x) => x.id === MEASURES[S.to.what].dataset);
  const x = S.to.list[at0()];
  return {
    cite: x ? cite(x, ground, S.to, { place: inPlace(S.to.county), ranked: byOther(S.to) ? `${rankedBy(S.to)} ` : "" }) : `${NONE}: ${phrase([S.to.what, S.to.age])}, ${inPlace(S.to.county)}, American Community Survey, January 2020 to December 2024.`,
    from: [[link("Census replicate estimates", SOURCE), " · ", link("Method", METHOD), ". Used for all-age poverty across Philadelphia roads when both counts and margins match the source throughout. Other comparisons use approximate margins."], [link(`American Community Survey, table ${tableOf(s)}`, `https://data.census.gov/table/ACSDT5Y2024.${tableOf(s)}`), `, January 2020 to December 2024. Commons data of ${long_(s.loaded)}.`], ["Tract lines, roads, water and railways: ", link("Census TIGER/Line, 2020", "https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.html"), ". We measure shared boundaries along the full tract lines before rounding. The map simplifies those lines for display. Neighborhoods: ", link("OpenDataPhilly", "https://opendataphilly.org/datasets/philadelphia-neighborhoods/"), "."], ["Health centers: ", link("HRSA", "https://data.hrsa.gov/topics/health-centers/"), `, ${asOf("regional:hrsa-health-center-sites")}. Benefits offices: `, link("OpenDataPhilly", "https://opendataphilly.org/datasets/free-food-and-meal-sites/"), `, ${asOf("regional:philadelphia-free-food-meal-sites")}. Some hospital locations: `, link("Pennsylvania Department of Health", "https://www.pasda.psu.edu/uci/DataSummary.aspx?dataset=909"), `, ${asOf("regional:pa-hospitals-2025")}, and the New Jersey Office of GIS.`]],
    counted: [S.to.what === "poverty" ? "People whose poverty status is known. Students living off campus count. Dormitories, prisons and nursing homes do not." : "Civilians outside institutions.", `A ranked pair shares at least ${SHORTEST} miles of boundary, has an estimated population of at least ${FEW} on each side, and a gap larger than its 90% margin. Each rate’s unrounded 90% margin must be at most ${WIDE} points. Ranks order selected examples by unrounded difference. Individual margins cannot establish rank. Parks, airports, bases, yards and pairs across the Delaware are left out. A gap does not show what caused it.`, "A tract is named by the neighborhood or municipality that holds most of it. Its rate is for the outlined tract alone.", "Health centers are HRSA-funded and look-alike sites, not every clinic. Distances are straight lines from the boundary."],
    marks: keyItems(new Set(["99", "90", "within"]), new Set(["none", "left", "clinic"]), Math.round(S.l.pt * 10)).map((x) => ({ mark: x.mark, text: x.name })),
    credit: `${s.notice.match(/^.*?certified by the Census Bureau\./)?.[0] ?? s.citation} Health centers: Health Resources and Services Administration, Bureau of Primary Health Care. Benefits offices: City of Philadelphia, provided as is. Hospital locations: Pennsylvania Department of Health, which disclaims responsibility for any analysis, interpretations or conclusions.` };
}
/* ---------- the list, in step with the ring ---------- */
let both = null, cols = [];
/** The people aged 18 to 24 among those in poverty, where they are most of them, and the other places on the ring that one tract of a pair also holds. */
const young = (i, d = S.to) => { const y = d.young?.[i], t = d.all[i]; return y && t.n && y.n / t.n >= .5 ? `${figure(y.n)} of the ${figure(t.n)} people in poverty are 18 to 24` : ""; };
const shares = (x, d = S.to) => [x.hi, x.lo].map((i) => { const r = d.list.filter((e) => e.key !== x.key && e.rank && e.rank <= MOST && (e.hi === i || e.lo === i)).map((e) => e.rank).sort((a, b) => a - b); return r.length ? `${called(ground, i)}, is also in ${r.length === 1 ? "rank" : "ranks"} ${r.length > 1 ? `${r.slice(0, -1).join(", ")} and ${r.at(-1)}` : r[0]}` : ""; }).filter(Boolean);
const wants = () => ({ young, shares, ground, clinics, benefits, now: () => S.to, dataset: () => MEASURES[S.to.what].dataset, onchoose: (id) => { if (id && id !== inHand()) pickKey(id); }, onpoint: (id) => { S.hover = id ?? ""; S.mouse = null; ask(); }, where: () => { const b = glass.getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; }, one: (x) => file([x], duo(ground, x)) });
/** Where the list covers the lower part of a wide page, the page can still be moved up so that the glass is seen above it. */
function beneath(is) {
  // Beside the page: the ring comes fully into view, with the title above it where there is room.
  if (is && !S.l.phone && !matchMedia("(max-width: 1100px)").matches) return requestAnimationFrame(() => { const y = stage.getBoundingClientRect().top + S.l.L.y, r = S.l.r * 1.36; if (y - r < 0 || y + r > innerHeight) scrollTo({ top: Math.max(top_() - 20, top_() + S.l.L.y + r + 12 - innerHeight), behavior: still.matches ? "instant" : "smooth" }); });
  const under = is && !S.l.phone && matchMedia("(max-width: 1100px)").matches; if (under) requestAnimationFrame(() => scrollTo({ top: top_() + S.l.L.y - S.l.r - 12, behavior: still.matches ? "instant" : "smooth" }));
}
/** Two lists take turns at the one icon: with a place to start from there is a column for the distance to it. */
function lists() {
  const make = () => { const p = pairs({ ...wants(), away: start }); p.table.onopen = (is) => { if (is !== state.value.list) state.set({ list: is }, { replace: true }); resize(true); tell(); if (S.to.list.length) go(at0()); beneath(is); }; p.table.opener = acts?.list ?? null; return p; };
  const was = both?.table, open = was?.isOpen; if (was && both.start === start) return both.table; if (open) { was.onopen = null; was.close(); } both = { ...make(), start }; cols = both.cols; if (open) both.table.open(acts.list, { quiet: true }); return both.table;
}
const table = { get el() { return lists().el; }, get isOpen() { return !!both?.table.isOpen; }, toggle: (by) => { fill(); both.table.toggle(by); }, open: (by, o) => { fill(); both.table.open(by, o); }, point: (id) => both?.table.point(id), set opener(n) { if (both) both.table.opener = n; } };
let filled = "";
function fill() {
  const t = lists(), d = S.to, k = `${d.key}|${start?.id ?? ""}`, on = d.list[at0()]?.key ?? null; if (filled !== k) { filled = k; cols.find((c) => c.id === "rank").head = byOther(d) ? `Rank ${rankedBy(d)}` : "Rank"; const ring = new Set(d.list.map((x) => x.key)); t.set({ rows: everyPair(), chosen: on, lit: d.n > MOST ? { says: "on the ring", has: (r) => ring.has(r.key) } : null, ...(state.value.sort && !t.sorted ? { sort: state.value.sort.split("-") } : {}) }); t.sorted = true; } else t.choose(on);
}
document.addEventListener("click", () => setTimeout(() => { if (!both?.table.isOpen) return; const o = both.table.order.join("-"), plain = start ? "away-up" : "gap-down"; if ((state.value.sort || plain) !== o) state.set({ sort: o === plain ? "" : o }, { replace: true }); }));
function file(rows, one) {
  const d = S.to, s = held.find((x) => x.id === MEASURES[d.what].dataset);
  save({ file: `${d.what}-adjacent-tracts${one ? "-pair" : ""}`, rows, cols, ground, total: d.total, clinics, benefits, dates: `Health centers: ${asOf("regional:hrsa-health-center-sites")}. Benefits offices: ${asOf("regional:philadelphia-free-food-meal-sites")}`, pair: !!one, shown: one ? "1 pair" : both.table.says, source: [...(rows.some((r) => r.H.replicated || d.base0[r.hi]?.replicated) ? [SOURCE, METHOD] : []), `U.S. Census Bureau, 2020–2024 American Community Survey 5-Year Estimates, table ${tableOf(s)}`, `https://data.census.gov/table/ACSDT5Y2024.${tableOf(s)}`, "Shared boundary lengths use full Census TIGER/Line 2020 tract lines in miles before rounding. The map shows simplified lines.", "Health centers: Health Resources and Services Administration, https://data.hrsa.gov/topics/health-centers/", ...(one ? ["Benefits offices: City of Philadelphia, https://opendataphilly.org/datasets/free-food-and-meal-sites/"] : [])],
    choices: { Measure: MEASURES[d.what].name, Age: MEASURES[d.what].ages[d.age], Place: inPlace(d.county), Boundary: KINDS[d.kind], "Ranked by": phrase(d.by), ...(rows[0] ? { "Rank margin method": method(d.base0[rows[0].hi]) } : {}), ...(one ? { Pair: one } : {}), ...(start ? { "Starting from": start.name } : {}), Address: location.href } });
}
const acts = corner({ at: "boundaries", reset: () => state.reset(), source, download: () => { fill(); file(both.table.rows); }, list: table }); stage.append(acts.el);

/* ---------- the answer, the ring's own words, and the key ---------- */
const said = { el: h("div", {}), set: (n) => said.el.replaceChildren(n) }, under1 = h("p", { class: "b-acts" }), head = $("#head"), keyBox = $("#key"), marks = key({ items: [] }); $("#say").append(h("p", { class: "b-about" }, h("span", {}, "Adjacent census tracts,"), " ", h("span", {}, "ACS 2020–24")), said.el, under1); keyBox.append(marks.el);
const act = (id, text, run) => h("button", { type: "button", class: "ev-act", id, onclick: run }, text), kindWord = word("kind", () => {});
kindWord.addEventListener("click", async () => { const d = S.to, counts = {}; for (const k of Object.keys(KINDS)) counts[k] = eligible(await rates(...d.by, d.county, k), ground.borders, d.county, k).length; kindSheet(kindWord, { counts, now: d.kind, jump: state.value.move === "jump", pick: (k) => choose({ kind: k || "any" }), motion: (m) => state.set({ move: m }, { replace: true }) }); });
/** What the ring is ranked by, in words, when that is not what is in view. */
const NOUN = { poverty: "poverty", uninsured: "no-insurance", disability: "disability" }, byOther = (d) => d.by[0] !== d.what || d.by[1] !== d.age;
const rankedBy = (d) => (d.by[0] === d.what ? `at ${ages(...d.by)}` : `for ${MEASURES[d.by[0]].name.toLowerCase()}${d.by[1] === "all" ? "" : ` at ${ages(...d.by)}`}`);
/** Goes back to the pair before, with the place and kind of boundary it was seen under if it is not among those shown now. */
function goBack(p) { const v = state.value, c = countyOf(v.county), was = inHand(); state.set({ last: was, ...(kindOf(v) && p.kind !== kindOf(v) ? { kind: "any" } : {}), ...(c && p.ca !== c && p.cb !== c ? { county: p.ca, near: "" } : {}), border: p.key }); }
/** Where one tract holds three places or more on the ring, what those are, and how many of those counted as poor in it are 18 to 24, where they are most. */
const extra = (d, x) => (i) => ({ young: young(i, d) ? d.young[i].n : 0, ranks: d.list.filter((e) => e.key !== x.key && e.rank && e.rank <= MOST && (e.hi === i || e.lo === i)).map((e) => e.rank).sort((a, b) => a - b) });
// A sensitivity check only. Keep the dial, URL and files on the published cutoff.
async function compareMargins(event) {
  const button = event.currentTarget, d = S.to, x = d.list[at0()];
  if (!x?.H.replicated) return;
  const approximate = await rates("poverty", "all");
  if (!button.isConnected) return;
  const slider = h("input", { type: "range", min: 5, max: 20, value: WIDE, id: "margin-cap" });
  const cap = h("output", { for: slider.id }), report = h("div", { "aria-live": "polite" });
  const row = (all) => {
    const test = all.map((r) => ({ ...r, ok: r.d >= FEW && r.moe !== null && r.moe <= +slider.value }));
    const ranked = eligible(test, ground.borders, d.county, d.kind), found = ranked.find((e) => e.key === x.key);
    const cells = [method(test[x.hi]), ...[x.hi, x.lo].map((i) => test[i].moe === null ? "—" : give(test[i].moe)), found ? `Rank ${found.rank}` : "Excluded", String(ranked.length)];
    return h("tr", {}, cells.map((v, i) => i ? h("td", {}, v) : h("th", { scope: "row" }, v)));
  };
  const update = () => {
    cap.textContent = `±${slider.value} points`;
    report.replaceChildren(h("table", {}, h("thead", {}, h("tr", {}, ["Method", tractNumber(ground.ids[x.hi]), tractNumber(ground.ids[x.lo]), "Pair", "Total"].map((t) => h("th", { scope: "col" }, t)))), h("tbody", {}, row(d.all), row(approximate))));
  };
  slider.addEventListener("input", update);
  update();
  openSheet(button, h("div", { class: "b-check", role: "dialog", "aria-label": "Compare margins" },
    h("b", {}, nameOf(x.b)), h("p", {}, duo(ground, x)),
    h("label", { for: slider.id }, "Maximum margin per tract ", cap), slider, report,
    h("p", {}, "Columns show the 90% margin for each tract in points, this pair’s rank and the total qualifying Philadelphia road pairs. Each side needs an estimated 100 people and the gap must exceed its own 90% margin."),
    h("p", {}, "The chart uses 80 Census replicates and a 10-point limit. This preview changes only the table above. Individual margins cannot establish rank."),
    act("close-margins", "Close", () => closeSheet(true))), { align: "end", dock: true, focus: slider });
}
const table1 = (x, d) => counts(x, ground, d, (p) => `rgb(${shade(p)})`, extra(d, x));
let keyed = "";
/** On a narrow drawing with the details open, the details give the pair in words. */
const beside = () => !!S.l.tight && !S.l.phone && table.isOpen;
function tell(i = at0()) {
  const d = S.to, x = d.list[i], v = state.value, n = Math.min(MOST, d.n), now = [d.what, d.age], other = byOther(d); said.el.hidden = !x || beside(); if (x) said.set(table1(x, d));
  const was = v.last && v.last !== x?.key ? ground.byKey.get(v.last) : null, prev = was && read(d.all, was), left = was && (d.kind && was.kind !== d.kind ? `across ${KINDS[was.kind]}` : d.county && was.ca !== d.county && was.cb !== d.county ? `in ${inPlace(was.ca)}` : "");
  const held = [under1, head].some((n) => n.contains(document.activeElement)) ? document.activeElement.id : "";
  const back = prev ? h("span", {}, left ? h("b", { id: "moved" }, x ? `Pair changed from one ${left}. ` : `The pair before was ${left}. `) : null, act("back", `Back to ${duo(ground, prev)}`, () => goBack(was))) : null, hold = beside() && !left;
  under1.replaceChildren(...[
    start && x ? h("span", {}, `${figure(miles(x.b, start), "miles", 1)} from ${start.name}`, act("start-clear", "Clear", () => state.set({ near: "", sort: "" }))) : null,
    x && !(table.isOpen && !S.l.phone) ? act("detail", "Tract details", () => { acts.list.focus({ preventScroll: true }); table.open(acts.list); }) : null,
    x?.gap === null && d.age !== "all" ? act("ages-all", "View all ages", () => choose({ age: "all" })) : null,
    S.l.tight ? null : back].filter(Boolean));
  kindWord.replaceChildren(KINDS[d.kind]); const noun = other ? `${NOUN[d.by[0]]} ` : "", when = other && (d.by[0] === d.what || d.by[1] !== "all") ? ` at ${ages(...d.by)}` : "", gaps = `${noun}${d.n === 1 ? "gap" : "gaps"}${when}`;
  head.replaceChildren(h("p", {}, ...(!d.n ? [h("b", {}, NONE)] : d.n > MOST ? [h("b", {}, `${n} examples`), ` of ${figure(d.n)} ${gaps}`] : [h("b", {}, `${d.n === 1 ? "The one" : `All ${n}`} ${gaps}`)])), ...(d.n ? [h("p", {}, "above the 90% margin")] : []), h("p", {}, "across ", kindWord), ...(x ? [h("p", { class: "b-method" }, x.H.replicated ? act("compare-margins", "Compare margins", compareMargins) : "Rates · " + method(x.H))] : []), ...(other ? [h("p", {}, act("rerank", `Rank by ${phrase(now, d.by)}`, rankNow))] : []), ...(S.l.tight && back && !hold ? [h("p", {}, back)] : []));
  if (held && !document.activeElement?.id) (stage.querySelector(`#${held}`) ?? dial).focus({ preventScroll: true });
  none.replaceChildren(h("p", {}, NONE), ...(d.age !== "all" ? [h("p", {}, act("all-ages", "View all ages", () => choose({ age: "all", border: "" })))] : d.kind ? [h("p", {}, act("all-kinds", "View any boundary", () => choose({ kind: "any" })))] : []));
  const tests = new Set(d.list.map((e) => e.test)), v0 = x ? home(x.b) : null, k = `${d.key}|${x?.key}|${v0?.w}|${S.l.pt}`; if (k !== keyed) { keyed = k; marks.items(keyItems(tests, v0 ? seenUnder(v0, ground, (t) => !d.all[t].ok, clinics) : new Set(), Math.round(S.l.pt * 10))); } if (table.isOpen) fill(); place();
}
/** The lines of type in a box, as they lie on the page. */
function inked(n) { const o = stage.getBoundingClientRect(), r = document.createRange(), w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT), out = []; while (w.nextNode()) { r.selectNodeContents(w.currentNode); for (const b of r.getClientRects()) if (b.width) out.push([b.left - o.left - 5, b.top - o.top - 2, b.width + 10, b.height + 4]); } return out; }
/** On a phone the words stand one under another below the ring, so where the city goes depends on how much is said. */
function place() {
  const { l } = S; if (!l.phone) { const t = $("#title"); $("#say").style.top = `${t.offsetTop + t.offsetHeight + 16}px`; const say = $("#say"); l.plan.seek = say.offsetTop + (under1.offsetTop || say.offsetHeight) - 4; l.plan.free = l.tight ? l.L.y + 63 : l.plan.seek; const top = Math.max(l.plan.top0 ??= l.plan.top, Math.min(say.offsetTop + say.offsetHeight + 12, l.plan.bottom - 110)); S.words = inked(say); if (top !== l.plan.top) { l.plan.top = top; if (S.plan && !tween) S.plan = planOf(S.to); } return; } S.words = null; const most = Math.max(20, ...S.to.list.map((x) => x.d)), top = l.L.y + l.r + l.gap + most * l.pt + 118; let y = top; for (const n of [head, keyBox, $("#say")]) { n.style.top = `${y}px`; y += n.offsetHeight + (n === head ? 14 : 28); }
  l.plan.top = y + 44; l.plan.bottom = l.plan.top + l.W * .74; const H = Math.round(l.plan.bottom + 112); if (H !== l.H) { l.H = H; stage.style.height = `${H}px`; canvas.style.height = `${H}px`; canvas.height = Math.round(H * dpr); S.h = H; } if (S.plan && !tween) S.plan = planOf(S.to);
}

/* ---------- page ---------- */
/** How far down the page the drawing begins. */
const top_ = () => host.getBoundingClientRect().top + scrollY;
/** How far down the glass must stand on a narrow page, so that the handle clears the words of every pair on the ring. */
function roomFor(d, room, r) {
  if (!d?.list.length) return start ? 490 : 420; const say = $("#say"), was = [...say.childNodes], top = $("#title"), brief = table.isOpen, wide = say.style.width; say.style.width = `${Math.max(230, room)}px`; let most = 0;
  for (const x of d.list) { say.replaceChildren(was[0], table1(x, d), ...(brief ? [] : [h("p", { class: "b-acts" }, start ? h("span", {}, `0.0 miles from ${start.name} Clear`) : null, h("span", {}, "Tract details"))])); most = Math.max(most, say.offsetHeight); if (brief) break; }
  if (brief) { say.replaceChildren(was[0]); most = say.offsetHeight + (start ? 72 : 0); }
  say.replaceChildren(...was); say.style.width = wide; const v = state.value, p = v.last && ground.byKey.get(v.last), away = p && ((d.kind && p.kind !== d.kind) || (d.county && p.ca !== d.county && p.cb !== d.county)), clear = (brief || away ? 88 + (byOther(d) ? 52 : 0) + (away ? 84 : 0) : 0) + (brief || away ? r * 1.36 : 0);
  return Math.max(clear, Math.round(top.offsetTop + top.offsetHeight + 16 + most + 14 + 64));
}
/** Where the title ends on a phone, where it may take three lines. */
function titleEnd() { stage.classList.add("b-phone"); const t = $("#title"); return t.offsetTop + t.offsetHeight; }
function size(d = S.to) {
  // The words keep to the page's own column. The ground reaches both edges of the window. Where the head of the page leaves less than the drawing needs, it is as high as a window and scrolls into it.
  const { width: W, left } = bleed(stage), low = innerHeight, phone = W < 700 || W / low < .85, V = phone ? W : (W - 2 * left) / COLUMN, x0 = phone ? 0 : left - (V * (1 - COLUMN)) / 2, high = Math.max(low - top_(), Math.min(low - 20, 760)), { r, tight, x } = glassFor(V, high); stage.classList.toggle("b-small", !phone && (V < 1100 || high < 640));
  stage.style.setProperty("--k-margin", `${left}px`);
  const base = phone ? titleEnd() : !tight ? 460 : roomFor(d, x0 + x - r - 60 - left, r), H = phone ? 1500 : Math.max(high, tight ? Math.round(base + r * 1.36 + (table.isOpen ? 200 : 128)) : 560), l = layout(W, H, base, phone, V, x0, high); l.base = base; l.r0 = r; stage.classList.toggle("b-phone", l.phone); stage.classList.toggle("b-narrow", !!l.tight); stage.style.height = canvas.style.height = `${H}px`; dpr = Math.min(3, devicePixelRatio || 1); canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); S.l = l; S.w = W; S.h = H; S.low = low; S.d = devicePixelRatio;
  l.margin = left;
  for (const n of [glass, dial]) Object.assign(n.style, { left: `${l.L.x - l.r}px`, top: `${l.L.y - l.r}px`, width: `${2 * l.r}px`, height: `${2 * l.r}px` });
  for (const n of [$("#say"), head, keyBox]) n.style.cssText = ""; if (!l.phone) { const wide = l.tight ? Math.max(230, l.L.x - l.r - 60 - l.margin) : l.L.x - l.r - l.gap - 40 * l.pt - 146 - l.margin; l.said = l.margin + wide; $("#say").style.width = `${wide}px`; keyBox.style.left = `${l.plan.x + l.plan.w / 2 + (l.H < 700 ? 12 : 28)}px`; }
}
function resize(must, next = S.to) { const low = innerHeight; const W = document.body.clientWidth; if (W < 240) return; if (W === S.w && (low === S.low || S.l.phone) && devicePixelRatio === S.d && must !== true) return; const was = beside(); tween?.step(1); tween?.done?.(); tween = null; size(next); for (const L of shown.values()) wipe(L); shown.clear(); const d = S.to; Object.assign(d, spacing(S.l, d.list.length)); place(); S.plan = planOf(d); const x = d.list[at()], g = x ? home(x.b) : wide(d.county); S.cam = { x: g.x, y: g.y, w: g.w }; S.rest = g.w; if (was !== beside()) tell(); ask(); }
async function apply(v) {
  const mine = ++run, [what, age] = valid(v.what, v.age); if (sheetOpen(acts.source) || ($("#compare-margins") && sheetOpen($("#compare-margins")))) closeSheet(); follow({ what, age }); acts.changed(!state.isDefault()); await starting(v); if (mine !== run) return; const d = await load(v); if (mine !== run) return; title(v); if (S.l.phone && titleEnd() !== S.l.base) resize(true, d); if (S.l.tight) { const l = S.l; if (Math.abs(roomFor(d, l.L.x - l.r - 60 - l.margin, l.r0) - l.base) > 1) resize(true, d); } if (S.to.key === d.key) { fold(true); const p = S.plan; tell(); S.plan = p; if (S.to.list.length) go(indexOf(S.to, v.border)); } else { fold(true); change(d, indexOf(d, v.border)); }
  if (v.list !== table.isOpen) v.list ? table.open(acts.list, { quiet: true }) : both.table.close();
}
async function starting(v) { if ((start?.id ?? "") === v.near) return; if (v.near) await gather(); start = v.near ? places0.find((p) => p.id === v.near) ?? null : null; S.start = start; }
addEventListener("resize", () => { if (S?.to) resize(); });
/** What could not be fetched is not shown under a new name: the address goes back to what stands on the page. */
function lost(e) { console.error(e); announce("That did not load"); const d = S.to; state.set({ what: d.what, age: d.age, county: d.county, kind: d.kind || "any", by: byOther(d) ? d.by.join("|") : "", border: d.list[at()]?.key ?? "", near: start?.id ?? "" }, { replace: true }); }
const face = (w, px) => document.fonts.load(`${w} ${px}px "Desk Plex"`).catch(() => []), known = (k) => (k && fair(ground.byKey.get(k)) ? k : "");
async function arrive() {
  // The opening figures are asked for beside the ground, not after it.
  requestRates(...valid(state.value.what, state.value.age).slice(0, 1), "all").catch(() => {}); const [g, { sources, sites: near }] = await Promise.all([loadGround(), get(from), face(600, 64), face(500, 22), face(400, 16)]).then(([g, b]) => [g, b]); ground = g; held = sources; const care = sites(near); clinics = care.filter((r) => r.kind === "clinic"); benefits = care.filter((r) => r.kind === "benefits"); S = { ground: g, t: 1, hover: "", atlas: 0, open: false, sites: clinics };
  if (beyond(state.value)) await whole(ground); await starting(state.value);
  mend(state, (v) => { const [what, age] = valid(v.what, v.age), by = split(v.by, what, age).join("|"); return { what, age, county: countyOf(v.county), kind: plain({ ...v, what, age, county: countyOf(v.county), border: known(v.border) }) && v.kind !== "any" ? "" : kindOf(v) || "any", by: by === `${what}|${age}` ? "" : by, border: known(v.border), last: known(v.last), near: start ? v.near : "", move: v.move === "jump" ? "jump" : "", sort: /^(pair|away|gap|margin|rank|name)-(up|down)$/.test(v.sort) ? v.sort : "" }; });
  const d = await load(state.value), v = state.value, has = (k) => d.list.some((x) => x.key === k); mend(state, () => ({ border: has(v.border) && v.border !== d.list[0]?.key ? v.border : "", last: v.last !== v.border ? v.last : "" }));
  // All is here. In one step the drawing takes the place of what the server wrote, and its title with it, so the page has one title throughout.
  const stood = [...host.childNodes], h1 = host.querySelector("h1"), words = [...h1.childNodes];
  try {
    for (const n of stood) n.remove(); h1.id = "title"; stage.prepend(h1); host.append(stage); colors(); title(v); size(d); acts.changed(!state.isDefault()); change(d, indexOf(d, v.border), true); ready(stage, state);
  } catch (e) { h1.removeAttribute("id"); h1.replaceChildren(...words); host.replaceChildren(...stood); throw e; }
  state.subscribe((a, keys) => { if (keys?.every((k) => ["list", "sort", "move"].includes(k))) return acts.changed(!state.isDefault()); apply(a).catch(lost); }); if (state.value.list) table.open(acts.list, { quiet: true }); new ResizeObserver(() => resize()).observe(host);
  const tint = () => { colors(); tell(); ask(); }; matchMedia("(prefers-color-scheme: dark)").addEventListener("change", tint); new MutationObserver(tint).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
}
arrive().catch((e) => fail(stage, e));
