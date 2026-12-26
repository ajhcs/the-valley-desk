import { q, createState, h, s, properName, COUNTIES, ready, fail } from "../shared/page.js";
import { matches, show, short, entity, rollup, find as nameOf } from "../shared/names.js";
import { corner, link, links, openSheet, closeSheet, find, mend } from "../shared/corner.js";
import { list, answer, say, who, download, copyId, gap } from "../shared/evidence.js";
import { build, runs, tally, KINDS, COUNTED, write } from "./model.js";

const DEF = { first: "temple-health", second: "main-line-health", by: "medicare", open: "", list: false };
const state = createState(DEF), main = document.querySelector("#app"), still = matchMedia("(prefers-reduced-motion: reduce)");
const plural = (n, k) => `${n} ${n === 1 ? KINDS[k].one : KINDS[k].many}`, count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ink = document.createElement("canvas").getContext("2d"), wide = (t, size = 13, bold = false) => { ink.font = `${bold ? 600 : 400} ${size}px "IBM Plex Sans"`; return ink.measureText(t).width; };
let M, table, acts, geo = null, at = new Map(), raf = 0, seenOpen = "", signs = new Map(), listed = "";

/* ---------- the page ---------- */
const word = (slot) => h("button", { type: "button", class: `k-word ${slot === "first" ? "a" : "b"}`, id: slot, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => choose(slot) });
const names = { first: word("first"), second: word("second") }, line = answer(), lost = h("p", { id: "lost", role: "status", hidden: true }), field = h("div", { id: "field" }), pic = s("svg", { id: "pic", role: "group", "aria-label": "Locations under the numbers that cover them" }), more = h("div", { id: "more", role: "region", "aria-label": "Chosen", hidden: true });
const counts = h("div", { id: "counts", role: "group", "aria-label": "Count by" }), key = h("ul", { id: "key", "aria-label": "Key" });
const countNames = ["a", "b"].map(tone => h("span", { class: `count-name ${tone}`, "aria-hidden": "true" }));
counts.append(...countNames);
const layers = { towns: s("g"), walls: s("g"), roofs: s("g") }; pic.append(layers.towns, layers.walls, layers.roofs); field.append(pic, more);
const page = h("div", { class: "page" }, h("div", { class: "top" }, h("div", { class: "what" }, h("h1", {}, "Hospitals by the number"), h("p", { id: "scope" }, "Inpatient hospital locations in the Philadelphia region, ", h("button", { type: "button", class: "ev-act", id: "counties", onclick: () => acts.source.click() }, "nine counties"), ", December 2026"), lost), h("div", { class: "pair", role: "group", "aria-label": "Two health systems" }, h("span", {}, names.first), h("span", {}, names.second)), counts), line.el, field, key);
line.el.classList.add("sr-only"); // the figures say it; this is for a reader who hears the page

const system = (slot) => M.systems.get(state.value[slot]), both = () => [system("first"), system("second")];
const chosen = () => { const o = state.value.open; if (!o) return null; if (o.startsWith("at.")) { const own = (x) => [...x.places, ...x.extra].find((p) => p.name === o.slice(3)), sys = both().find((x) => x.places.some((p) => p.name === o.slice(3))) ?? both().find(own); return sys ? { place: own(sys), sys, has: (z) => z === own(sys) } : null; }
  const [k, n] = o.split("."), sys = both().find((x) => x.places.some((p) => p[k] === n)); return sys && k === state.value.by ? { kind: k, num: n, sys, places: sys.places.filter((p) => p[k] === n), has: (z) => z[k] === n } : null; };
const open = (id) => state.set({ open: state.value.open === id ? "" : id });

/* ---------- words ---------- */
const brief = (x) => (x.name.length > 24 ? short(x.id) : x.name);
function speak() {
  const [a, b] = both(), k = state.value.by, A = who(brief(a), "var(--a)"), B = who(brief(b), "var(--b)"), P = KINDS.place.many, K = KINDS[k].many, d = a.count.place - b.count.place, e = a.count[k] - b.count[k];
  const pair = (x, z) => (x > z ? `${x} to ${z}` : `${z} to ${x}`), found = k !== "place" && a.none[k] + b.none[k] ? " found" : "", one = (n, c) => (n === 1 ? KINDS[c].one : KINDS[c].many);
  // Jointly owned hospitals are named where counting them the other way would change who has more.
  const gapOf = (c, pick) => Math.sign(tally(pick(a), c) - tally(pick(b), c)), turns = (c) => { const now = gapOf(c, (x) => x.places), named = (l) => (l.length > 2 ? [`${l.length} hospitals`] : l.map((p) => p.short)).join(" and "), all = (key) => [...new Set([...a[key], ...b[key]])];
    return [gapOf(c, (x) => x.places.filter((p) => !x.part.includes(p))) !== now ? named(all("part")) : "", gapOf(c, (x) => [...x.places, ...x.extra]) !== now ? named(all("extra")) : ""]; };
  const but = (...cs) => { const [yes, no] = cs.map(turns).reduce((m, x) => m.map((y, i) => y || x[i])), t = yes && no ? `, counting ${yes} but not ${no}, ${/ and /.test(yes + no) ? "all" : "both"} jointly owned` : yes ? `, counting jointly owned ${yes}` : no ? `, not counting jointly owned ${no}` : ""; return h("span", {}, t); };
  const alone = (c, f = "") => { const z = a.count[c] - b.count[c]; return z ? say`${z > 0 ? A : B} has more ${KINDS[c].many}${f}, ${pair(a.count[c], b.count[c])}${but(c)}.` : say`Each has ${a.count[c]} ${one(a.count[c], c)}${f}${but(c)}.`; };
  const some = [[a, A], [b, B]].filter(([x]) => x.count[k]), empty = [[a, A], [b, B]].filter(([x]) => !x.count[k]);
  const text = k === "place" ? alone("place") : some.length === 1 ? say`${alone("place")} ${some[0][1]} has ${plural(some[0][0].count[k], k)}.` : !some.length ? alone("place")
    : d && e && d > 0 === e > 0 ? say`${d > 0 ? A : B} has more ${P}, ${pair(a.count.place, b.count.place)}, and more ${K}${found}, ${pair(a.count[k], b.count[k])}${but("place", k)}.` : say`${alone("place")} ${alone(k, found)}`;
  const lack = k === "place" ? [] : empty.length === 2 ? [say` No ${KINDS[k].one} found for either.`] : [[a, A], [b, B]].filter(([x]) => x.none[k]).map(([x, X]) => (x.count[k] ? say` None found for ${x.none[k]} of ${x.count.place} at ${X}.` : say` No ${KINDS[k].one} found for ${X}.`));
  line.set(lack.length === 2 ? say`${text}${lack[0]}${lack[1]}` : lack.length ? say`${text}${lack[0]}` : text);
}
function head() {
  const [a, b] = both(), v = state.value; names.first.textContent = a.name; names.second.textContent = b.name;
  countNames.forEach((label, i) => { label.textContent = i ? b.name : a.name; });
  const phone = geo.phone, side = !phone && geo.W >= 1090, room = phone ? geo.W : side ? 262 : geo.W - 420, big = phone ? 26 : 22, long = Math.max(wide(a.name, big, true), wide(b.name, big, true)), size = Math.min(big, big * (room - 6) / long), box = names.first.closest(".pair"), two = size < 17; // a name too long for one line at a fair size takes two
  box.style.fontSize = `${two ? 17 : size}px`; box.style.width = two ? `${room}px` : ""; box.classList.toggle("two", two);
  for (const k of ["place", ...COUNTED]) counts.querySelector(`[data-by=${k}]`).replaceWith(column(k, a, b, v.by === k));
  const c = v.by === "place" ? [["house", "One hospital location, any size"]] : [["roof", `One ${KINDS[v.by].one}${{ medicare: " (CCN)", tax: " (EIN)" }[v.by] ?? ""}`], ["wall", "One hospital location, any size"]]; if (a.extra.length + b.extra.length) c.push(["part", "Half owned or less, not counted"]);
  key.replaceChildren(...c.map(([m, t]) => h("li", {}, mark(m), t)));
}
const column = (k, a, b, on) => { const x = h("button", { type: "button", "data-by": k, "aria-pressed": String(on), "aria-label": `${KINDS[k].head}: ${[a, b].map((z) => `${z.name} ${z.count[k] || "none found"}${z.count[k] && z.none[k] ? `, none found for ${count(z.none[k], "location")}` : ""}`).join("; ")}`, onclick: () => { state.set({ by: k, open: state.value.open.startsWith("at.") ? state.value.open : "" }); counts.querySelector(`[data-by=${k}]`).focus({ preventScroll: true }); } }, h("span", { class: "eave" }, h("span", {}, KINDS[k].head)), ...[[a, "a"], [b, "b"]].map(([z, c]) => h("b", { class: z.count[k] ? c : `${c} nil` }, h("span", {}, z.count[k] || "none found", z.count[k] && z.none[k] ? h("i", {}, `${z.none[k]} not`, h("br"), "found") : null)))); return x; };
const mark = (m) => s("svg", { width: /roof|none/.test(m) ? 34 : 24, height: 22, "aria-hidden": "true", viewBox: /roof|none/.test(m) ? "0 0 34 22" : "0 0 24 22", style: "--c: var(--text); --wall: var(--line)" }, m === "roof" ? s("path", { class: "roof", d: "M1 17L9 5H25L33 17Z" }) : m === "house" ? [s("path", { class: "roof", d: "M1 10L6 2H18L23 10Z" }), s("rect", { class: "wall", x: 3, y: 10, width: 18, height: 11 })] : m === "part" ? s("g", { class: "part" }, s("path", { class: "roof", d: "M1 10L6 2H18L23 10Z" }), s("rect", { class: "wall", x: 3, y: 10, width: 18, height: 11 })) : m === "none" ? s("path", { class: "frame", d: "M2 17L9 5H25L32 17Z" }) : [s("rect", { class: "wall", x: 1, y: 2, width: 22, height: 19 }), s("path", { class: "cross", d: "M10.5 6h3v3.5h3.5v3h-3.5v3.5h-3v-3.5h-3.5v-3h3.5z" })]);

const small = (m) => { const x = mark(m); x.setAttribute("width", 18); x.setAttribute("height", 16); return x; };

/* ---------- where everything stands ---------- */
const split = (t, w) => { const out = [""]; for (const x of t.split(" ")) { const next = `${out.at(-1)} ${x}`.trim(); if (out.at(-1) && wide(next, 13, true) > w) out.push(x); else out[out.length - 1] = next; } return out; };
const stake = (p, sys) => { const o = p.owners.find((x) => x.id === sys.id); return o ? `${+o.pct.toFixed(0)}% owned` : p.owners.length ? "jointly owned" : ""; }, everyone = (x) => [...x.places, ...x.extra];
function measure() {
  const W = Math.floor(main.clientWidth - 2 * parseFloat(getComputedStyle(page).paddingLeft)), phone = main.clientWidth < 620, all = both(), n = Math.max(...all.map((x) => everyone(x).length));
  const need = Math.max(...all.flatMap(everyone).flatMap((p) => p.short.split(" ").map((t) => wide(t, 13, true)))) + 6, most = Math.max(...all.flatMap((x) => COUNTED.flatMap((k) => runs(x.places, k).filter((r) => r.num).map((r) => r.places.length))));
  const ov = phone ? 5 : 8, fit = (W - 2 * ov) / (n + (n - 1) * .24); let cw = phone ? Math.min(102, Math.max(need, Math.min(102, (W - 2 * ov) / Math.max(most, 3.4)))) : fit >= Math.max(84, need) ? Math.min(Math.max(118, Math.min(184, ((innerHeight - 390) / 2 - 82) / .96)), fit) : Math.max(108, need);
  cw = Math.floor(cw); const roof = phone ? 42 : Math.max(44, Math.round(cw * .36)), tight = roof < 52; return { W, phone, ov, cw, gap: phone ? 15 : Math.max(22, Math.round(cw * .24)), roof, tight, slope: roof * (tight ? .42 : .62), wall: phone ? 62 : Math.round(cw * .6) }; // a low roof is steeper, so that its number and its stars both fit
}
function layout() {
  const g = geo, k = state.value.by, spots = new Map(), roofs = [], towns = [], pick = chosen(), systems = both();
  let y = 0, seat = null;
  systems.forEach((sys, i) => {
    const tone = i ? "b" : "a";
    let x = g.ov, row = [];
    const close = () => { if (!row.length) return; const tall = Math.max(...row.map((p) => p.lines.length)); let foot = y + g.roof + g.wall + 9 + tall * 17; const mine = pick && pick.sys === sys && row.some((p) => pick.has(p.place));
      if (mine && !seat) { const some = row.filter((p) => pick.has(p.place)); seat = { y: foot + 12, x: (some[0].x + some.at(-1).x + g.cw) / 2, tone }; fill(pick, tone); foot += 12 + more.offsetHeight + 6; }
      y = foot + (g.phone ? 18 : 22); row = []; x = g.ov; };
    for (const r of [...runs(sys.places, k), ...sys.extra.map((p) => ({ num: k === "place" ? p.id : p[k], places: [p], part: true }))]) {
      const w = r.places.length * g.cw; if (row.length && x + w > g.W - g.ov + 1) close();
      let piece = null; r.places.forEach((p, j) => {
        if (x + g.cw > g.W - g.ov + 1) { close(); piece = null; }
        if (!row.length) {
          towns.push({ tone, name: wide(sys.name, 16, true) > g.W ? short(sys.id) : sys.name, y: y + 15 });
          y += 26;
        }
        const tie = stake(p, sys), id = r.part ? `${p.id}~${sys.id}` : p.id, spot = { id, place: p, sys, part: Boolean(r.part), tone, x, y, L: j > 0 ? 1 : 0, R: j < r.places.length - 1 ? 1 : 0, up: r.num ? 1 : 0, lines: [...split(p.short, g.cw - 4), ...(tie ? [tie] : []), ...(r.part ? ["not counted"] : tie ? ["counted"] : [])], ties: (tie ? 1 : 0) + (r.part || tie ? 1 : 0) };
        spots.set(id, spot); row.push(spot); if (r.num) { if (!piece) roofs.push(piece = { id: k === "place" ? `at.${p.name}` : `${k}.${r.num}`, num: r.num, places: r.places, part: Boolean(r.part), tone, x, y, w: 0, first: j === 0 }); piece.w += g.cw; } x += g.cw;
      }); x += g.gap;
    }
    close(); y += i ? 0 : g.phone ? 10 : innerHeight < 760 ? 0 : 16;
  });
  return { spots, roofs, towns, seat, tall: y };
}

/* ---------- drawing ---------- */
const EASE = (t) => 1 - (1 - t) ** 3.2, f = (n) => n.toFixed(2);
function shape(p) { // one location, and its own piece of the roof; two pieces side by side make one roof
  const g = geo, n = p.node, w = g.cw, H = g.roof * p.up, l = 1 - p.L, r = 1 - p.R, slope = g.slope, lap = .4; n.g.setAttribute("transform", `translate(${f(p.x)} ${f(p.y)})`); n.g.style.opacity = p.seen;
  n.roof.setAttribute("d", H < .5 ? "" : `M${f(-g.ov * l - lap * p.L)} ${g.roof}L${f(slope * l - lap * p.L)} ${f(g.roof - H)}H${f(w - slope * r + lap * p.R)}L${f(w + g.ov * r + lap * p.R)} ${g.roof}Z`);
  n.frame.style.opacity = 1 - p.up;
}
function makePlace(id) {
  const n = {}; n.roof = s("path", { class: "roof" }); n.wall = s("rect", { class: "wall" }); n.frame = s("path", { class: "frame" }); n.panes = s("path", { class: "pane" }); n.cross = s("path", { class: "cross" }); n.door = s("path", { class: "door" }); n.name = s("g", { class: "names" }); n.none = s("text", { class: "none", "text-anchor": "middle" }, "none found"); n.ring = s("rect", { class: "ring", rx: 2 }); n.hit = s("rect", { class: "hit" });
  n.g = s("g", { class: "loc", role: "button", tabindex: "0", "data-loc": id }, n.roof, n.wall, n.frame, n.panes, n.cross, n.door, n.name, n.none, n.hit, n.ring); return n;
}
const press = (el, go) => { el.onclick = go; el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } }; };
function dress(p, pick) { // everything about a location that does not move
  const g = geo, n = p.node, w = g.cw, t = g.roof, H = g.wall, c = w / 2, u = Math.max(2.5, Math.round(H * .1) / 2), cy = t + H * .34, put = (e, o) => { for (const [k, v] of Object.entries(o)) e.setAttribute(k, v); }, on = pick?.has(p.place);
  const z = Math.max(2.5, w * .035); put(n.wall, { x: z, y: t, width: w - 2 * z, height: H }); n.frame.setAttribute("d", `M${-g.ov + 1} ${t - 1}L${g.slope} 1H${w - g.slope}L${w + g.ov - 1} ${t - 1}Z`); // a gap between the walls: separate places, one roof
  put(n.hit, { x: 0, y: t, width: w, height: H + 9 + p.lines.length * 17 }); put(n.ring, { x: 1, y: t + 1, width: w - 2, height: H + 9 + p.lines.length * 17 });
  n.cross.setAttribute("d", `M${c - u} ${cy - 3 * u}h${2 * u}v${2 * u}h${2 * u}v${2 * u}h${-2 * u}v${2 * u}h${-2 * u}v${-2 * u}h${-2 * u}v${-2 * u}h${2 * u}z`);
  const dw = Math.round(w * .1), dh = Math.round(H * .3), pw = Math.round(w * .085), ph = Math.round(H * .17); n.door.setAttribute("d", `M${c - dw} ${t + H}v${-dh}h${2 * dw}v${dh}z`);
  n.panes.setAttribute("d", [.13, .29, .71, .87].flatMap((a) => [.22, .56].map((b) => `M${f(w * a - pw / 2)} ${f(t + H * b)}h${pw}v${ph}h${-pw}z`)).join(""));
  n.name.replaceChildren(...p.lines.map((x, i) => s("text", { class: i >= p.lines.length - p.ties ? "tied" : "name", x: c, y: t + H + 20 + i * 17, "text-anchor": "middle" }, x))); put(n.none, { x: c, y: g.phone ? t - 6 : t * .5 + 9 }); n.none.style.display = p.up || state.value.by === "place" ? "none" : "";
  n.g.setAttribute("class", `loc s${p.tone}${p.part ? " part" : ""}${p.up ? "" : " open-top"}${on ? " on" : pick ? " rest" : ""}${pick?.place && state.value.by !== "place" && p.up && pick.place[state.value.by] === p.place[state.value.by] ? " mate" : ""}`); const k = state.value.by, num = k === "place" ? "" : p.place[k] ? `, ${KINDS[k].one} ${write(k, p.place[k])}` : `, no ${KINDS[k].one} found`;
  n.g.setAttribute("aria-label", `${p.place.show}, ${p.sys.name}${p.ties ? `, ${p.lines.slice(-p.ties).join(", ")}` : ""}${num}`); n.g.setAttribute("aria-expanded", String(Boolean(pick?.place === p.place))); press(n.g, () => open(`at.${p.place.name}`));
}
// A rating belongs to the shared number. Show it in the number’s detail panel.
const starsOf = (n) => M.card.get(n)?.stars ?? null;
function roofSigns(L, pick, now) { // a roof that stays the same roof keeps its number while it travels
  const g = geo, held = document.activeElement?.closest?.(".num")?.dataset.num, k = state.value.by, before = signs, many = L.roofs.filter((r) => r.places.length > 1 && r.first), forms = [(r, n) => `${n} covers ${r.places.length} locations`, (r, n) => `${n} covers ${r.places.length}`], fits = (t, r) => wide(t, 14, true) < r.w - g.roof * .5, tight = (t, r) => wide(t, 12, true) < r.w - g.roof * .3, say2 = forms.find((f) => many.every((r) => fits(f(r, write(k, r.num)), r))) ?? forms[1]; signs = new Map();
  layers.roofs.replaceChildren(...L.roofs.map((r) => {
    const plain = k === "place" ? "" : write(k, r.num), full = !r.first ? `${plain}, continued` : r.places.length > 1 ? say2(r, plain) : plain, sign = fits(full, r) ? full : fits(plain, r) || tight(plain, r) ? plain : "", small2 = sign && !fits(sign, r), on = pick && (k === "place" ? pick.has(r.places[0]) : pick.num === r.num);
    const e = s("g", { class: `num s${r.tone}${r.part ? " part" : ""}${on ? " on" : pick && !(pick.place && pick.place[k] === r.num) ? " rest" : ""}`, role: "button", tabindex: k === "place" || !r.first ? "-1" : "0", "data-num": r.id, "aria-expanded": String(Boolean(on)), "aria-label": k === "place" ? r.places[0].show : `${KINDS[k].one} ${plain}, covers ${count(r.places.length, "location")}${k === "medicare" ? ", open for Medicare rating" : ""}${r.part ? ", not counted" : ""}` },
      s("rect", { class: "hit", x: -g.ov, y: Math.min(0, g.roof - 40), width: r.w + 2 * g.ov, height: Math.max(40, g.roof) }), s("path", { class: "ring", d: `M${-g.ov} ${g.roof}L${r.first ? g.slope : 0} 0H${r.w - g.slope}L${r.w + g.ov} ${g.roof}Z` }), s("text", { class: small2 ? "sign close" : "sign", x: r.w / 2, y: g.roof * .5 + 9, "text-anchor": "middle" }, sign));
    const key = `${r.id}|${r.tone}|${r.first}|${r.w}`, old = now ? null : before.get(key); signs.set(key, { el: e, from: old ? { x: old.x, y: old.y, seen: old.seen } : { x: r.x, y: r.y, seen: 0 }, to: { x: r.x, y: r.y }, x: r.x, y: r.y, seen: 0 }); press(e, () => open(r.id)); return e;
  }));
  if (held) layers.roofs.querySelector(`[data-num="${CSS.escape(held)}"]`)?.focus({ preventScroll: true });
}
function draw(move = true) {
  geo = measure(); main.className = `${geo.phone ? "phone" : geo.W < 1090 ? "mid" : "full"}${innerHeight < 760 ? " short" : ""}`; geo = measure(); head(); speak();
  const pick = chosen(), L = layout(), now = !move || still.matches || !at.size; more.hidden = !L.seat;
  for (const [id, p] of L.spots) { const old = at.get(id); p.node = old?.node ?? makePlace(id); p.from = old ? { x: old.x, y: old.y, L: old.L, R: old.R, up: old.up, seen: old.seen } : { x: p.x, y: p.y, L: p.L, R: p.R, up: 0, seen: 0 }; p.to = { x: p.x, y: p.y, L: p.L, R: p.R, up: p.up, seen: 1 }; dress(p, pick); }
  for (const [id, p] of at) if (!L.spots.has(id)) p.node.g.remove(); at = L.spots; for (const p of at.values()) if (p.node.g.parentNode !== layers.walls) layers.walls.append(p.node.g);
  const order = [...at.values()]; if (order.some((p, i) => layers.walls.children[i] !== p.node.g)) { const held = document.activeElement; layers.walls.append(...order.map((p) => p.node.g)); if (held?.closest?.("#pic")) held.focus({ preventScroll: true }); }
  const were = new Map([...layers.towns.children].map((x) => [x.textContent, +x.getAttribute("y")])), town = L.towns.map((t) => { const el = s("text", { class: `town ${t.tone}`, x: 0, y: t.y }, t.name); return { el, from: were.get(t.name) ?? t.y, to: t.y }; }); layers.towns.replaceChildren(...town.map((t) => t.el)); roofSigns(L, pick, now);
  pic.setAttribute("width", geo.W); pic.setAttribute("height", L.tall); field.style.height = `${L.tall}px`;
  if (L.seat) { more.style.top = `${L.seat.y}px`; more.style.setProperty("--c", `var(--${L.seat.tone})`); more.querySelector(".tip").style.left = `${L.seat.x - 8}px`; }
  cancelAnimationFrame(raf); const start = performance.now(), changed = [...at.values()].some((p) => Object.keys(p.to).some((k) => Math.abs(p.to[k] - p.from[k]) > .01));
  const step = (time) => { const t = now ? 1 : Math.min(1, Math.max(0, (time - start) / 560)), e = EASE(t); for (const p of at.values()) { for (const k of Object.keys(p.to)) p[k] = p.from[k] + (p.to[k] - p.from[k]) * e; shape(p); } const o = now || !changed ? 1 : Math.max(0, (t - .55) / .45); more.style.opacity = o; for (const t2 of town) t2.el.setAttribute("y", f(t2.from + (t2.to - t2.from) * e));
    for (const g of signs.values()) { g.x = g.from.x + (g.to.x - g.from.x) * e; g.y = g.from.y + (g.to.y - g.from.y) * e; g.seen = g.from.seen + (1 - g.from.seen) * o; g.el.setAttribute("transform", `translate(${f(g.x)} ${f(g.y)})`); g.el.style.opacity = g.seen; } if (t < 1) raf = requestAnimationFrame(step); };
  step(start);
  if (state.value.open !== seenOpen) { seenOpen = state.value.open; if (L.seat) { const b = more.getBoundingClientRect(); if (b.bottom > innerHeight - 8) scrollBy({ top: Math.min(b.bottom - innerHeight + 24, b.top - geo.roof - geo.wall - 80), behavior: still.matches ? "instant" : "smooth" }); } }
  if (listed !== state.value.by) { listed = state.value.by; const lead = listed === "place" ? "system" : listed; table.set({ columns: [columns[0], ...columns.filter((c) => c.id === lead).map((c) => ({ ...c, always: true })), ...columns.slice(1).filter((c) => c.id !== lead).map((c) => (c.id === (lead === "medicare" ? "tax" : "medicare") ? { ...c, always: true } : c))], sort: [lead, "up"] }); }
  table.set({ rows: rows(), chosen: pick ? (pick.place ? pick.place.id : null) : null, lit: pick?.num ? { says: `under ${KINDS[pick.kind].one} ${write(pick.kind, pick.num)}`, has: (r) => pick.has(r.place) } : null }); acts.changed(!state.isDefault());
}

/* ---------- what stands under a roof ---------- */
const PAPERS = [[/Hospital_Enrollments/, "Medicare Hospital Enrollments, November 2026"], [/Additional_Addresses/, "Medicare Additional Addresses, November 2026"], [/Additional_NPIs/, "Medicare Additional NPIs, November 2026"], [/DATA\.Q3_2026/, "Medicare Provider of Services, third quarter 2026"], [/sais\.health\.pa\.gov/, "Pennsylvania hospital directory"], [/facbuilding/, "Pennsylvania building reviews"], [/data\.nj\.gov/, "New Jersey licensing directory"], [/va\.gov/, "Veterans Affairs location page"], [/gt990datalake/, "IRS Form 990 return"], [/standardcharges|pricelist|price|mrf/i, "Hospital’s own price file"]];
const paperName = (x) => PAPERS.find(([r]) => r.test(x.url))?.[1] ?? new URL(x.url).hostname.replace(/^www\./, ""), paper = (x) => link(paperName(x), x.url);
const proof = (p, k, n) => p.all[k].find((x) => x.num === n) ?? p.all[k][0], street = (p) => p.site.address.split(", ").filter((x) => !/administration|po box/i.test(x)).map((x) => properName(x)).join(", "), where = (p) => `${street(p)}, ${properName(p.site.city)}`;
const unitOf = (n, places) => { if (!/[ST]/.test(n)) return ""; const up = places.map((p) => p.of).find((x) => x && entity(x)?.kind === "hospital"), ccn = up && entity(up).ids.find((i) => /^ccn:\d{6}$/.test(i))?.slice(4); return up ? `The number of a unit of ${show(up)}${ccn ? `, ${ccn}` : ""}${ccn && !M.card.has(ccn) ? ", outside the nine counties" : ""}` : "The number of a unit; its hospital’s number is not known here"; };
const owned = (p) => { if (!p.owners.length) return null; const sum = p.owners.reduce((n, o) => n + o.pct, 0); return h("p", {}, `Owned ${p.owners.map((o) => `${+o.pct.toFixed(0)}% by ${o.name}`).join(", ")}${sum < 99 ? ", the rest by others" : ""}. `, link("Medicare hospital owners, November 2026", p.owners[0].url)); };
const ended = (d) => new Date(`${d}T00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
function facts(k, n, places) {
  if (k === "medicare") { const c = M.card.get(n); return [h("p", {}, c?.stars ? `Medicare rates this number ${c.stars} of 5 stars${places.length > 1 ? `, one rating for all ${places.length} locations` : ""}` : unitOf(n, places) || "Medicare published no star rating for this number")]; }
  if (k === "tax") { const x = M.filer.get(n), id = x && (nameOf(`filer-${n}`) ?? nameOf(n)), uni = id ? entity(id).relations.filter((r) => r.relation === "files for" && entity(r.to)?.kind === "university") : [], out = M.places.filter((p) => p.clinic && p.tax === n); return [h("p", {}, id ? `Legal filer: ${show(id)}` : "Tax return: none held"), x ? h("p", {}, `Latest return held: year ended ${ended(x.last)}`) : null, ...uni.map((r) => h("p", {}, `The return also covers the ${show(r.to)}`)), out.length ? h("p", {}, `Also used by ${count(out.length, "outpatient location")}, not counted`) : null]; }
  return [];
}
function shutIt() { const pick = chosen(), o = state.value.open; state.set({ open: "" }); pic.querySelector(o.startsWith("at.") ? `[data-loc="${CSS.escape(pick.place.id)}"], [data-loc^="${CSS.escape(pick.place.id)}~"]` : `[data-num="${CSS.escape(o)}"]`)?.focus({ preventScroll: true });
}
function fill(pick, tone) {
  const shut = h("button", { type: "button", id: "shut", "aria-label": "Close", onclick: () => shutIt() }, s("svg", { width: 14, height: 14, "aria-hidden": "true" }, s("path", { d: "M1 1L13 13M13 1L1 13", stroke: "currentColor", "stroke-width": 1.75 })));
  let left, right;
  if (pick.place) { const p = pick.place; left = [h("h2", {}, p.show), h("p", {}, where(p)), owned(p), p.medicare && unitOf(p.medicare, [p]) ? h("p", {}, unitOf(p.medicare, [p])) : null];
    const row = (k, n, x, note) => h("li", {}, h("span", {}, k), n ? h("span", {}, copyId(n), note ? h("span", {}, ` ${note}`) : null) : h("span", {}, "none found"), x ? h("span", {}, paper(x)) : h("span", {}));
    right = [...COUNTED.map((k) => { const n = p[k], mates = n ? M.systems.get(p.system).places.filter((z) => z[k] === n).length - 1 : 0, unit = p.all[k].map((x) => x.num).filter((x) => x !== n); return row(KINDS[k].head.replace(/s$/, ""), n && write(k, n), n && proof(p, k, n), [mates ? `shared with ${count(mates, "other")}` : "", unit.length ? `(${k === "state" ? "building" : "unit"} ${unit.join(", ")})` : ""].filter(Boolean).join(" ")); }), ...(p.all.npi.length ? p.all.npi : [null]).map((x) => row("Provider number (NPI)", x?.num, x))]; }
  else { const { kind: k, num: n, places } = pick; left = [h("p", {}, KINDS[k].head.replace(/s$/, "")), h("h2", { id: "num" }, copyId(write(k, n))), ...facts(k, n, places)];
    right = places.map((p) => { const x = proof(p, k, n); return h("li", {}, h("button", { type: "button", class: "ev-act", onclick: () => open(`at.${p.name}`) }, p.show), h("span", {}, where(p)), h("span", {}, paper(x), x.num !== n ? `, ${k === "state" ? "building" : "unit"} ${x.num}` : null)); }); }
  more.hidden = false; more.replaceChildren(h("div", { class: "tip" }), h("div", { class: "cols" }, h("div", {}, left), h("ul", {}, right)), shut);
}

/* ---------- another system ---------- */
function choose(slot) {
  const other = slot === "first" ? "second" : "first", ids = [...M.systems.values()].sort((a, b) => b.places.length - a.places.length || a.name.localeCompare(b.name)).map((x) => x.id), k = state.value.by, box = h("div", { role: "group", "aria-label": "Health systems" });
  const fillRows = (text) => { box.replaceChildren(...matches(text, ids).map(({ id, by }) => { const x = M.systems.get(id), here = state.value[slot] === id; return h("button", { type: "button", class: "k-row", "aria-pressed": String(here), "data-id": id, onclick: () => { closeSheet(true); if (here) return; state.set({ [slot]: id, ...(state.value[other] === id ? { [other]: state.value[slot] } : {}), open: "" }); } }, h("span", { class: "sys" }, h("span", {}, x.name, by ? h("span", { class: "why" }, by) : null), h("span", { class: "n" }, k === "place" ? count(x.count.place, "location") : `${x.count[k] || "none found"} for ${count(x.count.place, "location")}`))); })); if (!box.children.length) box.append(h("p", {}, "No match")); };
  const f = find({ placeholder: "Hospital or health system", "aria-label": "Find a hospital or health system", oninput: () => fillRows(f.input.value) }); fillRows(""); openSheet(names[slot], h("div", { class: "pick" }, f.el, box), geo.phone ? {} : { focus: f.input });
}

/* ---------- list, source, download ---------- */
const NONE = () => gap("unreported", "none found"), rows = () => both().flatMap((x) => x.places.map((p) => ({ id: p.id, place: p, name: p.show, system: x.name, medicare: p.medicare ?? NONE(), tax: p.tax ? write("tax", p.tax) : NONE(), state: p.state ?? NONE(), stars: starsOf(p.medicare) ? `${starsOf(p.medicare)} of 5` : gap("unreported", "none published"), npi: p.all.npi.map((n) => n.num).join(", ") || NONE(), town: properName(p.site.city), county: COUNTIES[p.site.county_fips], address: street(p) })));
const columns = [{ id: "name", head: "Hospital location", value: (r) => r.name }, { id: "medicare", head: "Medicare number", value: (r) => r.medicare, width: 100, means: "The CMS Certification Number the location reports under. A unit’s number is counted under its hospital’s." }, { id: "tax", head: "Tax number", value: (r) => r.tax, width: 100, means: "The federal employer number of the billing organization." }, { id: "state", head: "State number", value: (r) => r.state, width: 100, means: "The hospital’s number in the state health department’s directory of facilities." }, { id: "stars", head: "Medicare star rating", value: (r) => r.stars, record: true, means: "Medicare’s overall rating, 1 to 5 stars. It is given to the Medicare number, so every location under that number has the same one." }, { id: "system", head: "Health system", value: (r) => r.system, width: 140 }, { id: "town", head: "Town", value: (r) => r.town, width: 110 }, { id: "county", head: "County", value: (r) => r.county, record: true }, { id: "address", head: "Address", value: (r) => r.address, record: true }, { id: "npi", head: "Provider numbers (NPI)", value: (r) => r.npi, record: true }];
const FROM = [["Hospital General Information, star ratings, November 2026", "https://data.cms.gov/provider-data/dataset/xubh-q36u", "Centers for Medicare & Medicaid Services"], ["Hospital Enrollments, with additional addresses and NPIs, November 2026", "https://data.cms.gov/provider-characteristics/hospitals-and-other-facilities/hospital-enrollments", "Centers for Medicare & Medicaid Services"], ["Hospital All Owners, November 2026", "https://data.cms.gov/provider-characteristics/hospitals-and-other-facilities/hospital-all-owners", "Centers for Medicare & Medicaid Services"], ["Hospital directory", "https://www.pa.gov/agencies/health/facilities", "Pennsylvania Department of Health"], ["Facility licensing directory", "https://healthapps.nj.gov/facilities/acSetSearch.aspx?by=name", "New Jersey Department of Health"]];
const COUNTING = ["Open hospitals and hospital campuses with inpatient care in Bucks, Chester, Delaware, Montgomery and Philadelphia counties, Pennsylvania, and Burlington, Camden, Gloucester and Mercer counties, New Jersey. Outpatient locations and transplant programs are left out.", "Health systems are as of December 2026, from a reviewed list of names. A hospital counts with the system that owns more than half of it. One of which a system owns less is drawn in outline and not counted.", "A unit’s Medicare number counts under its hospital’s where that is known. None found means the review found no number, not that none exists.", "Tax numbers come from the hospitals’ own price files and Form 990 returns.", "Medicare publishes one star rating for each Medicare number, 1 to 5 stars."];
/** The sentence to cite: both systems by locations and by the number chosen, what is jointly owned, what was not found, the open number, and who published. */
function cite() {
  const [a, b] = both(), k = state.value.by, pick = chosen(), and = (l) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : l[0]), kind = (n) => `${n} ${n === 1 ? KINDS[k].one : KINDS[k].many}`;
  const held = (x, p) => { const o = p.owners.find((z) => z.id === x.id); return o ? `${+o.pct.toFixed(0)}% owned` : "jointly owned"; };
  const each = (x) => `${x.name} had ${count(x.count.place, "open inpatient hospital location")}${k === "place" ? "" : x.count[k] ? ` under ${kind(x.count[k])}` : `, with no ${KINDS[k].one} found`}`;
  const out = k === "place" ? [] : [a, b].filter((x) => x.count[k] && x.none[k]).map((x) => `No ${KINDS[k].one} was found for ${x.none[k]} of ${x.count.place} at ${x.name}.`);
  const share = [a, b].flatMap((x) => [...(x.part.length ? [`${x.name}’s count includes ${and(x.part.map((p) => `${p.show} (${held(x, p)})`))}.`] : []), ...(x.extra.length ? [`${x.name}’s count leaves out ${and(x.extra.map((p) => `${p.show} (${held(x, p)})`))}.`] : [])]);
  const one = pick?.num ? `${KINDS[k].one[0].toUpperCase()}${KINDS[k].one.slice(1)} ${write(k, pick.num)} covers ${count(pick.places.length, "location")}: ${and(pick.places.map((p) => p.show))}.${k !== "medicare" ? "" : starsOf(pick.num) ? ` It has ${pick.places.length > 1 ? "one Medicare star rating for all of them" : "a Medicare star rating"}, ${starsOf(pick.num)} of 5.` : " It has no Medicare star rating."}` : pick?.place ? `${pick.place.show}: ${and(COUNTED.map((c) => (pick.place[c] ? `${KINDS[c].one} ${write(c, pick.place[c])}` : `no ${KINDS[c].one} found`)))}.` : "";
  const from = [`Centers for Medicare & Medicaid Services, ${pick?.num && k === "medicare" ? "Hospital Enrollments, Hospital All Owners and Hospital General Information" : "Hospital Enrollments and Hospital All Owners"}, November 2026`, ...(k === "tax" ? ["hospitals’ own price files and Form 990 returns"] : []), "Pennsylvania and New Jersey health departments, hospital directories"];
  return [`In the nine-county Philadelphia region in December 2026, ${each(a)}, and ${each(b)}.`, ...out, ...share, k === "medicare" ? "A unit’s number is counted under its hospital’s where that is known." : "", one, "Outpatient locations are left out.", `Sources: ${from.join("; ")}.`].filter(Boolean).join(" ");
}
const source = () => ({ cite: cite(), from: [links(FROM)], counted: COUNTING, marks: [{ mark: small("roof"), text: "One number, over every location it covers" }, { mark: small("none"), text: "None found" }, { mark: small("part"), text: "Half owned or less, not counted" }] });
const save = () => download({ file: `hospital-numbers-${state.value.first}-${state.value.second}`, what: "Hospital locations and the numbers that cover them", choices: { "Health systems": both().map((x) => x.name).join(" and "), "Counted by": KINDS[state.value.by].many,
  ...(chosen()?.num ? { "Selected number": write(chosen().kind, chosen().num) } : {}),
  ...(chosen()?.place ? { "Selected location": chosen().place.show } : {}),
  Totals: both().map((x) => `${x.name}: ${["place", ...COUNTED].map((k) => (x.count[k] ? plural(x.count[k], k) : `no ${KINDS[k].many} found`)).join(", ")}`).join("; ") }, shown: table.says, dates: "December 2026; Medicare files of October and November 2026", definitions: [...COUNTING, ...both().flatMap((x) => x.extra.map((p) => `Not counted: ${p.show}, ${stake(p, x)} by ${x.name}${p.medicare ? `, Medicare number ${p.medicare}` : ""}.`))], source: ["Centers for Medicare & Medicaid Services, state health departments, hospitals’ price files", FROM[1][1]], columns, rows: table.rows });

try {
  const [sites, linked, ids, cards, filers, owners] = await Promise.all([q("sites"), q("links"), q("ids"), q("cards"), q("filers"), q("owners"), document.fonts.load('600 13px "IBM Plex Sans"'), document.fonts.load('400 13px "IBM Plex Sans"')]);
  M = build({ sites, links: linked, ids, cards, filers, owners }); if (M.lost.length) console.warn("No name for", M.lost);
  const known = (id) => { if (M.systems.has(id)) return id; const e = nameOf(id), up = e && rollup(e, "ownership"); return M.systems.has(up) ? up : null; }, wrong = ["first", "second"].map((x) => state.value[x]).filter((x) => !known(x));
  mend(state, (v) => { v = { ...v, first: known(v.first), second: known(v.second) }; const first = v.first ?? [DEF.first, DEF.second].find((x) => x !== v.second), second = M.systems.has(v.second) && v.second !== first ? v.second : [DEF.second, DEF.first].find((x) => x !== first), by = KINDS[v.by] ? v.by : DEF.by, here = [first, second].flatMap((x) => everyone(M.systems.get(x))), [k, ...n] = v.open.split("."); return { first, second, by, open: k === "at" ? (here.some((p) => p.name === n.join(".")) ? v.open : "") : k === by && [first, second].some((x) => M.systems.get(x).places.some((p) => p[k] === n.join("."))) ? v.open : "" }; });
  if (wrong.length) { lost.hidden = false; lost.textContent = `No health system called “${wrong.join("” or “").slice(0, 60)}”`; }
  main.append(page); counts.append(...["place", ...COUNTED].map((k) => h("button", { "data-by": k })));
  table = list({ name: "Locations", things: ["hospital location", "hospital locations"], columns, sort: ["medicare", "up"], needs: 700, mark: (r) => { const x = small("house"); x.setAttribute("style", ""); x.setAttribute("class", r.system === system("first").name ? "sa" : "sb"); return x; }, record: (r) => ({ links: [...new Map((geo.phone ? [...COUNTED.flatMap((k) => r.place.all[k]), ...r.place.all.npi] : []).map((x) => [paperName(x), [paperName(x), x.url]])).values(), ["Location", r.place.site.roster_url]] }), search: (r) => [r.place.site.name, r.place.short, ...Object.values(r.place.all).flat().map((x) => x.num)].join(" "), where: (id) => at.get(id)?.node.g, onchoose: (id) => state.set({ open: id ? `at.${M.places.find((p) => p.id === id).name}` : "" }), onpoint: (id) => { for (const [k, p] of at) p.node.ring.style.stroke = k === id ? "var(--text)" : ""; } });
  acts = corner({ reset: () => state.reset(), source, download: save, list: table }); main.append(acts.el);
  table.onopen = (is) => state.set({ list: is }, { replace: true });
  draw(false); state.subscribe((v, changed) => { if (!lost.hidden && !(changed?.length === 1 && changed[0] === "list")) lost.hidden = true; if (changed?.length === 1 && changed[0] === "list") { acts.changed(!state.isDefault()); return; } draw(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && state.value.open && !e.defaultPrevented && !document.querySelector(".k-sheet:not([hidden])")) { e.preventDefault(); shutIt(); } });
  let last = main.clientWidth; new ResizeObserver(() => { if (main.clientWidth > 200 && Math.abs(main.clientWidth - last) > 1) { last = main.clientWidth; requestAnimationFrame(() => draw(false)); } }).observe(main);
  if (state.value.list) table.open(acts.list, { quiet: true });
  ready();
} catch (e) { fail(e); }
