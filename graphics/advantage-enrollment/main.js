import { createState, h, s as svg, ready, fail, announce, fmt } from "../shared/page.js";
import { corner, openSheet, closeSheet, link, mend } from "../shared/corner.js";
import { list, key, figure, agree, gap, WITHHELD, download } from "../shared/evidence.js";
import { load, SHORES, county, placeName } from "./data.js";
import { plan, turned } from "./land.js";
import { BERTHS, berth, lines, names, touch } from "./river.js";

const app = document.querySelector("#app"), still = matchMedia("(prefers-reduced-motion: reduce)");
const START = "independence", MOVE = 560, ARRIVE = 1150, TINY = 3, VOID = 12, EQUAL = "Equal shares";
/** Lines on the water, like depths on a chart: where the two shares are equal, and where one is three times the other. */
const LEANS = [{ q: .5, name: EQUAL }, { q: .25, name: "3× in PA" }, { q: .75, name: "3× in NJ" }];
const NONE = gap("na", "no entry"), GONE = { withheld: WITHHELD, none: NONE }, MONTH = "December 2026", FILE = "https://www.cms.gov/files/zip/monthly-enrollment-cpsc-december-2026.zip";
const mix = (a, b, t) => a + (b - a) * t, clamp = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));
/** --m-ease, cubic-bezier(.3, 0, .1, 1), solved for time. */
const ease = (t) => { const b = (p, a, c) => 3 * a * p * (1 - p) ** 2 + 3 * c * p * p * (1 - p) + p ** 3; let lo = 0, hi = 1; for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (b(m, .3, .1) < t) lo = m; else hi = m; } return b(lo, 0, 1); };

try {
  const data = await load(); await Promise.all(["400 16px", "600 16px", "600 64px"].map((f) => document.fonts.load(`${f} "IBM Plex Sans"`)));
  const by = new Map(data.companies.map((c) => [c.id, c])), state = createState({ company: START, county: "", list: false, sort: "gap.down" });
  /** county=42101,34007 picks one county on each shore. Anything else means the whole shore. */
  const read = () => { const fs = String(state.value.county).split(","); return { co: by.get(state.value.company) ?? by.get(START), places: SHORES.map((x) => fs.find((f) => x.counties.includes(f)) ?? x.code) }; };
  mend(state, () => { const { co, places } = read(); return { company: co.id, county: places.filter((p) => p.length > 2).join(","), sort: /^(name|a|b|ab|gap|n|where|na|nb|ha|hb)\.(up|down)$/.test(state.value.sort) ? state.value.sort : "gap.down" }; });
  const whole = (p) => p.length === 2;
  const pick = (id) => { if (id !== read().co.id) state.set({ company: id }); };
  const settle = (side, p) => { const now = read().places; if (now[side] === p) return; now[side] = p; state.set({ county: now.filter((x) => !whole(x)).join(",") }); };
  /** On the land, a second press lets the county go. */
  const press = (b) => settle(b.side, read().places[b.side] === b.f ? SHORES[b.side].code : b.f);

  /* ---------- figures and the words for them ---------- */
  const known = (v) => v.state === "known", value = (v) => (known(v) ? v.share : GONE[v.state]), counts = (n) => `${fmt.n(n)} plan ${n === 1 ? "count" : "counts"}`;
  /** Two shares and what lies between them, with the decimals at which the three agree. */
  const pair = (a, b, least = 1) => (known(a) && known(b) ? agree(a.share, b.share, { unit: "%", least, most: 4 }) : { a: figure(value(a), "%", least), b: figure(value(b), "%", least), apart: null, decimals: least });
  /** What lies between the two shares, drawn as a measured length over the water. For a company only pointed at, its name and share stand by each place until the pointer leaves. */
  function spread(co, ahead) {
    const v = places.map((p) => data.share(co, p)), pr = pair(...v), said = pr.apart ? `${pr.apart} apart` : "", one = document.documentElement.classList.contains("one");
    sides.forEach((x, i) => { x.of.classList.toggle("ahead", !!ahead); x.of.replaceChildren(...(ahead ? [`${co.name} `, h("b", {}, known(v[i]) ? [pr.a, pr.b][i] : GONE[v[i].state].word)] : x.base)); });
    // It stands between the two headings and in the middle of the page.
    const [a, b] = sides.map((x) => (one ? x.of : x.tot.textContent ? x.tot : x.where).getBoundingClientRect()), l = g.phone ? a.right + 16 : Math.max(a.right, W - b.left) + 28, end = g.phone ? g.pad : l;
    apart.style.left = `${l}px`; apart.style.right = `${end}px`; apart.classList.toggle("ahead", !!ahead); apart.classList.toggle("gone", !said || width(said, true, 16) > W - l - end); apart.replaceChildren(h("i"), " ", h("b", {}, said), " ", h("i"));
  }

  /* ---------- what is on the page ---------- */
  const root = svg("svg", { id: "river", role: "group", "aria-label": "Companies between the two shores" }), layer = (cls) => root.appendChild(svg("g", { class: cls }));
  const blocksAt = layer("blocks"), shores = [0, 1].map(() => root.appendChild(svg("path", { class: "shoreline" }))), water = root.insertBefore(svg("path", { class: "water" }), shores[0]), evens = LEANS.map((x) => ({ ...x, line: root.appendChild(svg("path", { class: x.q === .5 ? "even" : "even third" })), text: root.appendChild(svg("text", { class: x.q === .5 ? "equal" : "equal third" }, x.name)) })), countyAt = layer("counties");
  const shades = layer("shades"), under = layer("under"), moors = [0, 1].map(() => root.appendChild(svg("path", { class: "moor" }))), ropes = [0, 1].map(() => root.appendChild(svg("line", { class: "rope" }))), knot = root.appendChild(svg("circle", { class: "knot" })), wet = root.appendChild(svg("clipPath", { id: "wet" }, svg("path"))).firstChild, moats = layer("moats"), twins = layer("twins"), fleet = layer("fleet"), tips = [0, 1].map((i) => root.appendChild(svg("text", { class: `tip-end ${i ? "b" : "a"}` }))), focus = root.appendChild(svg("path", { class: "focus" }));
  const blocks = SHORES.flatMap((x, side) => x.counties.map((f) => ({ f, side, path: blocksAt.appendChild(svg("path", { class: "block", role: "button", tabindex: "0", "data-county": f })), text: countyAt.appendChild(svg("text", { class: "county" }, county(f))) })));
  const ships = data.companies.map((c) => {
    const moat = moats.appendChild(svg("circle", { class: "moat" })), shade = shades.appendChild(svg("circle")), disc = under.appendChild(svg("circle")), ring = svg("circle"), arcs = [0, 1].map(() => svg("path", { class: "arc" })), text = svg("text");
    return { c, id: c.id, moat, shade, disc, ring, arcs, text, g: fleet.appendChild(svg("g", { class: "co", role: "button", tabindex: "-1", "data-co": c.id }, ring, ...arcs, text)), q: .5, n: 0, s: 0, t: 0, r: 0 };
  });
  const word = h("button", { type: "button", class: "k-word", "aria-expanded": "false" }), title = h("h1", {}, word, " ", h("span", {}, "Medicare Advantage members")), what = h("p", { class: "what" }, `Share of published enrollment, ${MONTH}`), apart = h("p", { class: "apart" });
  const sides = SHORES.map((x, i) => { const counties = h("p", { class: "shore-counties" }), of = h("p", { class: "of" }), tot = h("span", { class: "tot" }), where = h("button", { type: "button", class: "k-word where", "aria-haspopup": "listbox", "aria-expanded": "false" }); return { counties, of, tot, where, el: h("section", { class: `side ${i ? "b" : "a"}`, "aria-label": x.state }, h("p", { class: "name" }, where, tot), of, counties), v: 0 }; });
  const small = (...x) => svg("svg", { viewBox: "0 0 26 18", width: 26, height: 18 }, ...x), legend = key({ items: [
    { id: "area", name: "Size: members", mark: small(svg("rect", { x: 1, y: 3, width: 9, height: 12, class: "m-land" }), svg("circle", { cx: 18.5, cy: 9, r: 6.5, class: "m-co" })) },
    { id: "rope", name: "Thickness: share", mark: small(svg("path", { d: "M0 9H13", class: "m-rope", "stroke-width": 9 }), svg("path", { d: "M13 9H26", class: "m-rope", "stroke-width": 2 })) },
    { id: "place", name: "Nearer a shore: higher share", mark: small(svg("path", { d: "M1 1V17M25 1V17", class: "m-bank" }), svg("circle", { cx: 7.5, cy: 9, r: 4, class: "m-co" })) },
    { id: "even", name: "Equal shares", mark: small(svg("path", { d: "M13 1C10 6 16 12 13 17", class: "m-even" })) },
    { id: "berth", name: "Position along river is arbitrary", mark: small(svg("path", { d: "M13 2V16M9.5 5.5L13 2L16.5 5.5M9.5 12.5L13 16L16.5 12.5", class: "m-way" })) },
    { id: "gone", name: "Dotted: 10 or fewer, withheld", mark: small(svg("path", { d: "M13 2A7 7 0 0 0 13 16", class: "m-co" }), svg("path", { d: "M13 2A7 7 0 0 1 13 16", class: "m-gone" })) },
  ] }), item = (t) => [...legend.el.querySelectorAll(".ev-name")].find((x) => x.textContent.startsWith(t)), across = item("Position along"), middle = item("Equal").closest(".ev-item");

  /* ---------- the list ---------- */
  let places = read().places, paired = true; const NEITHER = { known: "", withheld: "withheld", none: "no entry" };
  const counted = (a, b) => (known(a) && known(b) ? "both sides" : known(a) ? `PA side, NJ ${NEITHER[b.state]}` : known(b) ? `NJ side, PA ${NEITHER[a.state]}` : a.state === b.state ? `neither, ${NEITHER[a.state]}` : `PA ${NEITHER[a.state]}, NJ ${NEITHER[b.state]}`);
  const rowsOf = () => data.companies.map((c) => { const [a, b] = places.map((p) => data.share(c, p)), n = a.n + b.n; return { id: c.id, c, name: c.name, a, b, g: pair(a, b, 2), n: n || (a.hid + b.hid ? WITHHELD : NONE), gap: known(a) && known(b) ? Math.abs(a.share - b.share) : a.state === "withheld" || b.state === "withheld" ? WITHHELD : NONE }; });
  const inPlace = (i) => placeName(places[i]), people = (v) => (v.n ? v.n : GONE[v.state]);
  /** On a phone both shares stand in one column, so that the two sides can still be read down the list. */
  const both = { id: "ab", get head() { return `${inPlace(0)} / ${inPlace(1)}`; }, of: "percent", first: "down", kind: "number", value: (r) => (known(r.a) ? r.a.share : known(r.b) ? r.b.share : gap(r.a.state === "withheld" || r.b.state === "withheld" ? "withheld" : "na", r.a.state === r.b.state ? GONE[r.a.state].word : `${GONE[r.a.state].word} / ${GONE[r.b.state].word}`)), show: (v, r) => ["a", "b"].map((k) => r.g[k].replace("%", "")).join(" / ") };
  const columns = [
    { id: "name", head: "Company", value: (r) => r.name }, both,
    ...["a", "b"].map((k, i) => ({ id: k, get head() { return inPlace(i); }, unit: "%", value: (r) => value(r[k]), show: (v, r) => r.g[k], first: "down" })),
    { id: "gap", head: "Gap", unit: "points", value: (r) => (paired && r.gap?.gap ? gap(r.gap.gap, "n/a") : r.gap), show: (v, r) => r.g.apart.replace(/ .*/, "") },
    { id: "n", head: "Members", of: "both", value: (r) => r.n },
    { id: "where", head: "Counted on", record: true, value: (r) => counted(r.a, r.b) },
    ...["a", "b"].map((k, i) => ({ id: `n${k}`, get head() { return `Members, ${inPlace(i)}`; }, record: true, value: (r) => people(r[k]) })),
    ...["a", "b"].map((k, i) => ({ id: `h${k}`, get head() { return `Withheld plan counts, ${inPlace(i)}`; }, record: true, value: (r) => r[k].hid })),
  ];
  /** The plans behind a company's count, by contract. They add up to its members in each place. */
  function plansOf(c) {
    const box = h("div", { class: "plans" }), here = [...places], grown = () => dispatchEvent(new Event("resize"));
    data.plans(c).then((all) => {
      const ps = all.map((p) => { const [a, b] = here.map((x) => data.planIn(p, x)); return { ...p, a, b, n: a.n + b.n }; }).filter((p) => p.a.state !== "none" || p.b.state !== "none").sort((x, y) => y.n - x.n || x.name.localeCompare(y.name)), open = ps.filter((p) => p.n), shut = ps.filter((p) => !p.n);
      const cell = (v) => h("td", { class: known(v) ? null : "word" }, known(v) ? fmt.n(v.n) : GONE[v.state].word);
      const groups = (some) => [...Map.groupBy(some, (p) => p.contract)].map(([id, list]) => h("tbody", {}, h("tr", {}, h("th", { colspan: 3, scope: "rowgroup" }, `${[...new Set(list.map((p) => p.sold_as))].join(", ")}, contract ${id}`)), list.map((p) => h("tr", {}, h("td", {}, `${p.name} `, h("span", { class: "pid" }, `plan ${p.plan}`)), cell(p.a), cell(p.b)))));
      const table = h("table", {}, h("thead", {}, h("tr", {}, h("th", { scope: "col" }, `${fmt.n(ps.length)} ${ps.length === 1 ? "plan" : "plans"}`), here.map((p) => h("th", { scope: "col" }, placeName(p))))), groups(open));
      const more = shut.length ? h("button", { type: "button", class: "ev-act", onclick: () => { table.append(...groups(shut)); const last = table.querySelectorAll("tbody")[Map.groupBy(open, (p) => p.contract).size]; last.tabIndex = -1; last.focus({ preventScroll: true, focusVisible: false }); more.remove(); grown(); } }, `Show ${fmt.n(shut.length)} ${shut.length === 1 ? "plan" : "plans"} with every count withheld`) : null;
      box.replaceChildren(...(ps.length ? [table, more].filter(Boolean) : [h("p", {}, "No plan in either place")])); grown();
    }).catch(() => { box.replaceChildren(h("p", {}, "The plans could not be loaded")); grown(); });
    return box;
  }
  const table = list({ name: "Companies", things: ["company", "companies"], columns, keep: true, needs: 780, sort: state.value.sort.split("."), search: (r) => [r.c.parent, ...r.c.contracts],
    record: (r) => ({ facts: [["Owner", `${r.c.parent}, as Medicare listed it in ${MONTH}`]], more: plansOf(r.c), links: [["Medicare, enrollment by plan and county", FILE]] }),
    where: (id) => ships.find((k) => k.id === id)?.g, onchoose: (id) => id && pick(id), onpoint: (id) => hover(ships.find((k) => k.id === id) ?? null, true) });

  /** Two columns for the shares, or one that holds both. */
  function pairUp(is) { if (is === paired) return; paired = is; for (const c of columns.filter((x) => x.id === "a" || x.id === "b")) c.record = is; if (is) columns.splice(1, 0, both); else columns.splice(columns.indexOf(both), 1); table.set({ rows: rowsOf(), chosen: read().co.id, ...(!is && table.order[0] === "ab" ? { sort: ["a", table.order[1]] } : {}) }); }
  const narrow = () => { const w = document.documentElement.clientWidth; return w < 600 && w >= 380; }; if (!narrow()) pairUp(false);

  /* ---------- what leaves the page ---------- */
  const DEFINED = ["Members: people enrolled in a Medicare Advantage plan, counted by the plan they are in and the county they live in. A count of members does not show which hospitals or doctors a plan covers", "Share: a company's members out of all members counted by plan in that place", "withheld: Medicare lists the company's plans there and withholds every count, each 10 or fewer. The members are not known, and may be none", "no plan: Medicare lists no plan of the company there", "Withheld plan counts: one for each plan in each county whose count is 10 or fewer. Those members are in no figure here", `Companies: those with at least one published count in the 9 counties. ${data.unseen} more have only withheld counts, and are not listed`, "5 PA counties: Bucks, Chester, Delaware, Montgomery and Philadelphia. 4 NJ counties: Burlington, Camden, Gloucester and Mercer"];
  const save = () => { const { co } = read(), [A, B] = places.map(placeName); download({ file: "medicare-advantage-delaware", what: "Medicare Advantage members by company on each side of the Delaware", dates: MONTH, shown: table.says, choices: { Company: co.name, "Pennsylvania side": A, "New Jersey side": B }, definitions: DEFINED, source: ["Medicare, Monthly Enrollment by Contract, Plan, State and County", FILE], rows: table.rows, columns: [
    { head: "Company", value: (r) => r.name }, { head: `Owner listed by Medicare, ${MONTH}`, value: (r) => r.c.parent }, { head: "Contracts with a published count", value: (r) => r.c.contracts.join(" ") }, { head: "Counted on", value: (r) => counted(r.a, r.b) },
    { head: `Share, ${A}`, unit: "%", value: (r) => value(r.a) }, { head: `Share, ${B}`, unit: "%", value: (r) => value(r.b) }, { head: "Gap", unit: "percentage points", value: (r) => r.gap, means: "the larger share less the smaller, before rounding" }, { head: "Members, both places", unit: "members", value: (r) => r.n, means: "the published counts added up. A withheld count is not in it" },
    ...["a", "b"].flatMap((k, i) => [{ head: `Company members, ${[A, B][i]}`, unit: "members", value: (r) => people(r[k]) }, { head: `All members, ${[A, B][i]}`, unit: "members", value: () => data.total(places[i]) }, { head: `Withheld plan counts, ${[A, B][i]}`, unit: "counts", value: (r) => r[k].hid }]),
    ...SHORES.flatMap((x) => x.counties.map((f) => ({ head: `Members, ${county(f)} County, ${x.state}`, unit: "members", value: (r) => people(data.share(r.c, f)) }))) ] }); };
  /** The answer in full for the company and the two places on the page. */
  function cite() {
    const { co, places: ps } = read(), v = ps.map((p) => data.share(co, p)), g = pair(...v), where = ps.map((p, i) => (whole(p) ? `${placeName(p).replace(/PA|NJ/, SHORES[i].state)} (${SHORES[i].counties.map(county).sort().join(", ").replace(/, (\w+)$/, " and $1")})` : `${county(p)} County, ${SHORES[i].state}`)), and = (i) => `of the ${fmt.n(data.total(ps[i]))} Medicare Advantage members counted by plan in ${where[i]}`;
    const one = v.map((x, i) => (known(x) ? `${co.name} had ${i ? g.b : g.a} ${and(i)} (${fmt.n(x.n)} people)` : x.state === "withheld" ? `Medicare withheld every count for ${co.name} in ${where[i]}` : `The enrollment file has no ${co.name} entry for ${where[i]}`)), hid = v.map((x) => x.hid);
    return [`In ${MONTH}, ${one[0]}, and ${known(v[0]) && known(v[1]) ? one[1].replace(`${co.name} had `, "") : one[1]}${g.apart ? `: ${g.apart.replace("points", "percentage points")} apart` : ""}.`, `Members are counted by county of residence.`,
      `Plan counts of 10 or fewer in a county are withheld and left out${hid[0] + hid[1] ? `, among them ${hid[0]} and ${hid[1]} of ${co.name}’s in the two places` : ""}.`, `Source: Centers for Medicare & Medicaid Services, Monthly Enrollment by Contract, Plan, State and County, ${MONTH}.`].join(" ");
  }
  const source = () => ({ cite: cite(),
    from: [`Medicare, ${MONTH}`, [link("Enrollment by plan and county", FILE)]],
    counted: ["Members of Medicare Advantage plans, by the company Medicare lists as the owner that month and the county where they live.", `A plan’s count of 10 or fewer in a county is withheld, and is in no figure. ${data.unseen} more companies have only such counts, and are not listed.`, "Members do not show which hospitals a plan covers."] });
  const acts = corner({ reset: () => state.set({ company: START, county: "" }), source, download: save, list: table });
  app.append(title, what, apart, ...sides.map((x) => x.el), root, legend.el, acts.el);

  /* ---------- measuring ---------- */
  const pen = document.createElement("canvas").getContext("2d"); let W, H, tall, g, map, first = true, moving = false;
  const width = (t, bold, px = g.small ? 13 : 16) => { pen.font = `${bold ? 600 : 400} ${px}px "IBM Plex Sans"`; return pen.measureText(t).width; };
  const xy = (s, t) => (g.phone ? [W - s, g.top + t] : [g.inset + t, g.top + s]);
  const path = (pts) => "M" + pts.map(([s, t]) => xy(s, t).map((v) => v.toFixed(1)).join(" ")).join("L");
  function measure() {
    app.style.minHeight = ""; W = app.clientWidth; H = app.clientHeight; const phone = turned(W, H), cls = document.documentElement.classList; tall = H;
    cls.toggle("down", phone); cls.toggle("small", W < 600); cls.toggle("low", !phone && H < 760); cls.toggle("tight", !phone && W < 1040); pairUp(narrow());
    const pad = phone ? Math.max(20, W * .052) : Math.round(Math.max(36, W * .045)), wide = W - 2 * pad; app.style.setProperty("--pad", `${pad}px`);
    across.textContent = `${phone ? "Left or right" : "Up or down"} position is arbitrary`; across.closest(".ev-item").classList.toggle("turned", phone); middle.hidden = !(W < 600 || (W < 900 && H < 760)); legend.el.style.width = phone ? "" : `${wide - 192}px`; const head = width("5 PA counties", true, 22) + 10 + width(`${fmt.n(data.total("42"))} of ${fmt.n(data.total("42"))} members`, false, 16); cls.toggle("one", phone ? head < wide : head * 2 + 40 < wide);
    const lead = phone ? 14 : cls.contains("low") ? 18 : 44, t4 = parseFloat(getComputedStyle(title).lineHeight) * (phone ? 2 : 1), shore = sides[0].el.offsetHeight + (phone || W < 950 ? 36 : 20), keyed = legend.el.offsetHeight, said = what.offsetHeight;
    title.style.top = `${lead}px`; title.style.height = `${t4}px`; what.style.top = `${lead + t4 + 8}px`; const above = lead + t4 + 8 + said + (phone ? 12 : cls.contains("low") ? 10 : 24), top = Math.round(above + shore + 10), foot = Math.round(phone ? shore + 12 + keyed + 12 + 48 : Math.max(60, keyed + 20));
    H = Math.max(H, top + foot + (phone ? Math.min(560, W * 1.2) : 300)); if (H > tall) app.style.minHeight = `${H}px`;
    g = plan(W, H, data.members, data.companies[0].all, { top, foot }); map = g.map; g.pad = pad; g.big = parseFloat(getComputedStyle(title).fontSize); root.setAttribute("viewBox", `0 0 ${W} ${H}`);
    sides[0].el.style.top = apart.style.top = `${above}px`; sides[1].el.style.top = `${phone ? H - foot + 8 : above}px`; legend.el.style.top = `${phone ? H - foot + shore + 16 : H - foot + 12}px`;
    for (const i of [0, 1]) shores[i].setAttribute("d", path(map.line(map.shore[i], 0, map.S)));
    water.setAttribute("d", path([...map.line(map.shore[0], 0, map.S), ...map.line(map.shore[1], 0, map.S).reverse()]) + "Z"); wet.setAttribute("d", water.getAttribute("d"));
    for (const b of blocks) b.path.setAttribute("d", path(map.blocks[b.f].points) + "Z");
  }
  /** A name too long for its line steps down a size, and only then shrinks. */
  function fit() {
    const room = W - 2 * g.pad; for (const el of g.phone ? [word, title.lastChild] : [title]) { el.style.fontSize = ""; if (el.offsetWidth <= room) continue; el.style.fontSize = "var(--t-3)"; const w = el.offsetWidth; if (w > room) el.style.fontSize = `${Math.floor(220 * room / w) / 10}px`; }
  }

  /* ---------- where everything goes ---------- */
  /** Places along the river for companies as big and as far over as they are at one moment. */
  const home = (id) => BERTHS[g.phone ? "down" : "across"][id] ?? .5, lane = (k) => (k.lane ?? home(k.id)) * map.S;
  const float = (list) => berth(list.map((k) => ({ id: k.id, r: k.void ? VOID : k.r, s: lane(k), t: map.place(lane(k), k.q) })), { S: map.S, edge: g.phone ? 6 : 12, pad: g.phone ? 6 : 10 });
  /** The county under a point, or nothing over the water. */
  const ground = (x, y) => { const s = g.phone ? W - x : y - g.top, t = g.phone ? y - g.top : x - g.inset; return blocks.find(({ f }) => { const b = map.blocks[f]; if (s < b.s0 || s >= b.s1) return false; const [lo, hi] = b.t(s); return t >= lo && t < hi; })?.f ?? null; };
  const radius = (n) => Math.sqrt(n * g.unit / Math.PI);
  function aim({ co, places }) {
    const all = data.companies.map((c) => { const [a, b] = places.map((p) => data.share(c, p)), sum = a.share + b.share, n = a.n + b.n; return { id: c.id, name: c.name, a, b, n, r: radius(n), q: sum ? b.share / sum : a.state === b.state ? .5 : a.state === "none" ? 1 : 0 }; });
    const me = all.find((n) => n.id === co.id); me.void = !me.n; for (const k of all) k.lane = home(k.id);
    // With no count at all, only the county says where it is: it waits at that county's bank.
    if (me.void && me.a.state !== me.b.state) { const b = map.blocks[places[me.q]]; if (b) me.lane = clamp(me.lane, (b.s0 + VOID) / map.S, (b.s1 - VOID) / map.S); }
    const at = float(all);
    for (const k of all) { k.s = at.get(k.id) ?? lane(k); k.t = map.place(k.s, k.q); [k.x, k.y] = xy(k.s, k.t); k.seen = k.r >= TINY || (k === me && k.n > 0); }
    // The line runs to the land that is chosen: the near bank for a state, the county itself for a county.
    const circles = all.filter((k) => k.seen), hits = (k, x1, y1, w) => { const dx = x1 - me.x, dy = y1 - me.y, u = clamp(((k.x - me.x) * dx + (k.y - me.y) * dy) / (dx * dx + dy * dy || 1), 0, 1); return k.r + w / 2 + 2 - Math.hypot(me.x + dx * u - k.x, me.y + dy * u - k.y); }; if (!me.seen) circles.push({ id: me.id, x: me.x, y: me.y, r: VOID });
    /** What a line of this width would run into on its way. */
    const blocked = (x1, y1, w) => circles.reduce((n, k) => { if (k.id === me.id) return n; const into = hits(k, x1, y1, w); return into > 0 ? n + 50 + into * 3 : n; }, 0);
    const ends = [me.a, me.b].map((v, i) => {
      const b = map.blocks[places[i]], w = v.state === "known" ? Math.max(1.5, v.share * (g.phone ? .62 : 1)) : v.state === "withheld" ? 2 : 0, past = g.phone ? 5 : 12, tight = g.phone && b && b.s1 - b.s0 < width(county(b.f), true, 13) + 24, deep = b ? (g.phone ? (tight ? 0 : 8) : 24) : 0, near = w / 2 + (tight ? 2 : 8);
      const lo = b ? b.s0 + near : w / 2 + 4, hi = b ? b.s1 - near : map.S - w / 2 - 4, from = clamp(me.s, lo, hi), into = b ? (b.s1 - b.s0) * .2 : 0; let best = null;
      // Straight across if it can, and round whatever is in the way if it cannot.
      for (let d = 0; d <= map.S; d += 6) for (const s of d ? [from - d, from + d] : [from]) {
        if (d && (s < lo || s > hi)) continue; const bank = b?.inner ? b.t(s)[1] : map.shore[i](s), t = i ? clamp(Math.max(bank + Math.min(deep, (map.T - bank) * .35), me.t + me.r + past), 0, map.T - 5) : Math.max(5, Math.min(b ? Math.max(bank - deep, Math.min(bank, b.t(s)[0]) + 6) : bank, me.t - me.r - past)), [x, y] = xy(s, t), thin = b ? Math.max(0, (g.phone ? 14 : 34) - (b.t(s)[1] - b.t(s)[0])) : 0;
        const c = thin * 3 + d * .22 + (d && !b ? 24 : 0) + (b && from !== me.s ? Math.max(0, into - Math.min(s - b.s0, b.s1 - s)) * .5 : 0) + (w ? blocked(x, y, w) : 0); if (!best || c < best.c) best = { c, s, t, w };
      }
      return best;
    });
    const band = ends.filter((e) => e.w).map((e) => { const [x, y] = xy(e.s, e.t); return { x0: me.x, y0: me.y, x1: x, y1: y, w: e.w }; });
    for (const k of all) k.crossed = k.seen && k.id !== me.id && band.some((l) => hits(k, l.x1, l.y1, l.w) > 2);
    const onLine = (b, pad = 3) => band.some((l) => { const cut = Math.min(.5, l.w / 2 / (Math.hypot(l.x1 - l.x0, l.y1 - l.y0) || 1)); for (let i = 0; i <= 60; i++) { const p = mix(cut, 1 - cut, i / 60); if (touch({ x: mix(l.x0, l.x1, p), y: mix(l.y0, l.y1, p), r: l.w / 2 }, b, pad)) return true; } return false; });
    const size = 13, labels = new Map(), solid = [];
    // Each end of the line carries its share, or the word for why there is none, as near the end as there is clear room, always inside the picture.
    const met = (a, b, pad = 0) => a.x0 < b.x1 + pad && a.x1 > b.x0 - pad && a.y0 < b.y1 + pad && a.y1 > b.y0 - pad;
    const agreed = pair(me.a, me.b), frame = { x0: (g.phone ? 0 : g.inset) + 5, x1: W - (g.phone ? 0 : g.inset) - 5, y0: g.top + 4, y1: H - g.foot - 4 };
    /** County names stay on their own land, clear of everything on it: level where the land is wide enough, up the strip where it is not, and not at all where neither is clear. */
    const nameLand = (placed) => blocks.map((b) => {
      const m = map.blocks[b.f], w = width(county(b.f), true, size) / 2 + 1, h = 8, [lo, hi] = m.roomy; let best = null;
      for (const up of g.phone ? [false] : [false, true]) { const along = g.phone ? w + 3 : (up ? w : h) + 5, half = up ? h : g.phone ? h : w, reach = g.phone ? h : up ? w : h;
        for (let i = 0; i <= 40; i++) for (const deep of [.5, .4, .6, .3, .7, .2, .8]) {
          const s = mix(lo + along, hi - along, i / 40), spans = [-1, -.5, 0, .5, 1].map((u) => m.t(clamp(s + u * (g.phone ? w : reach), m.s0 + .1, m.s1 - .1))), t0 = Math.max(...spans.map((x) => x[0])), t1 = Math.min(...spans.map((x) => x[1])), t = mix(t0, t1, deep), [x, y] = xy(s, t), dx = up || g.phone && false ? h : w, dy = up ? w : h, box = { x0: x - dx, x1: x + dx, y0: y - dy, y1: y + dy };
          const over = Math.max(0, t0 + half + 3 - t) + Math.max(0, t + half + 3 - t1) + Math.max(0, along * 2 - (hi - lo)) / 2, hit = circles.reduce((n, k) => n + (touch(k, box, 1) ? 1 : 0), 0) + (onLine(box, 2) ? 2 : 0) + (placed ? [...ends.map((e) => e.box), ...solid].filter((o) => met(o, box, 2)).length : 0);
          const c = Math.abs(i - 20) + Math.abs(deep - .5) * 20 + (up ? 60 : 0) + over * 24 + hit * 170; if (!best || c < best.c) best = { c, x, y, box, up, off: hit > 0 || over > 6 };
        } }
      if (placed) Object.assign(b, { x: best.x, y: best.y, up: best.up, off: best.off }); return { f: b.f, box: best.box, off: best.off };
    });
    const settled = nameLand(false);
    /** A share stands where it can only be read one way: on the chosen county, or on open water by the shore. Never on a county it is not the share of. */
    const seat = (i, px) => {
      const v = i ? me.b : me.a, text = i ? agreed.b : agreed.a, w = width(text, true, px) / 2 + 1, hh = px * .42, e = ends[i], [ex, ey] = xy(e.s, e.t), own = whole(places[i]) ? null : places[i], mr = me.seen ? me.r : VOID; let best = null;
      for (let dx = -230; dx <= 230; dx += 5) for (let dy = -140; dy <= 140; dy += 5) {
        const x = clamp(ex + dx, frame.x0 + w, frame.x1 - w), y = clamp(ey + dy, frame.y0 + hh, frame.y1 - hh), box = { x0: x - w, x1: x + w, y0: y - hh, y1: y + hh };
        // As near as it can be to the outer part of its own line.
        let c = Infinity; for (let u = 0; u <= .5; u += .125) { const px1 = mix(ex, me.x, u), py1 = mix(ey, me.y, u); c = Math.min(c, Math.hypot(Math.max(box.x0 - px1, 0, px1 - box.x1), Math.max(box.y0 - py1, 0, py1 - box.y1)) + u * Math.hypot(ex - me.x, ey - me.y) * .3 + (Math.abs(x - px1) + Math.abs(y - py1)) * .1); }
        if (best && c >= best.c) continue;
        const far = Math.hypot(Math.max(Math.abs(x - me.x) + w, 0), Math.abs(y - me.y) + hh), inMe = far < mr - 3; if (inMe) c += 10; else if (touch({ x: me.x, y: me.y, r: mr }, box, 4)) c += 90;
        if (g.phone ? (i ? y < me.y : y > me.y) : (i ? x < me.x : x > me.x)) c += 60;
        for (const k of circles) if (k.id !== me.id && touch(k, box, 4)) c += 110;
        if (best && c >= best.c) continue; let mine = 0, wet = 0, wrong = 0;
        for (const p of [0, .25, .5, .75, 1]) for (const q of [0, .5, 1]) { const f = ground(mix(box.x0, box.x1, p), mix(box.y0, box.y1, q)); if (!f) wet++; else if (f === own) mine++; else wrong++; }
        c += wrong * 45 + (mine && wet ? 34 : 0) + settled.reduce((n, x) => n + (!x.off && met(x.box, box, 1) ? (x.f === own ? 44 : 12) : 0), 0); if (best && c >= best.c) continue; if (onLine(box, 5)) continue; best = { c, x, y, box };
      }
      best ??= { c: 1e4, x: ex, y: ey, box: { x0: ex - w, x1: ex + w, y0: ey - hh, y1: ey + hh } }; return { c: best.c, lx: best.x, ly: best.y, px, text, box: best.box };
    };
    // Both shares are set in one size, the largest at which both have a clear place.
    let seats = null; for (const [k, px] of (g.small ? [g.big, 22, 16] : [g.big, 30, 22, 16]).filter((x, i) => !i || x < g.big).entries()) {
      const two = [me.a, me.b].map((v, i) => seat(i, known(v) ? px : Math.min(px, g.small ? 16 : 22))), c = Math.max(two[0].c, two[1].c) + k * 40; if (!seats || c < seats.c) seats = { c, two }; if (c < 60 + k * 40) break;
    }
    if (met(seats.two[0].box, seats.two[1].box, 4)) { const two = [me.a, me.b].map((v, i) => seat(i, 16)); if (!met(two[0].box, two[1].box, 2)) seats = { two }; }
    ends.forEach((e, i) => { Object.assign(e, seats.two[i]); solid.push(e.box); });
    const count = `${fmt.n(me.n)} members`; let mark = null;
    if (me.seen) { // the count, under the line or over it, if the circle has the room
      const forms = g.phone ? [[fmt.n(me.n), "members"], [count]] : [[count], [fmt.n(me.n), "members"]];
      for (const [big, text] of (g.small ? [true, false] : [true]).flatMap((x) => forms.map((t) => [x, t]))) { if (mark) break; const row = big ? 20 : 16, w = Math.max(...text.map((t) => width(t, true, big ? 16 : 13))) / 2, hh = text.length * row / 2; let best = null;
        for (let dx = g.phone ? -me.r : 0; dx <= (g.phone ? me.r : 0); dx += 3) for (let dy = -me.r; dy <= me.r; dy += 3) { if (Math.hypot(Math.abs(dx) + w + 4, Math.abs(dy) + hh - 3) > me.r) continue; const box = { x0: me.x + dx - w, x1: me.x + dx + w, y0: me.y + dy - hh, y1: me.y + dy + hh }, c = Math.hypot(dx, dy) + (dy < 0 ? 12 : 0); if ((!best || c < best.c) && !onLine(box, 4) && !solid.some((o) => met(o, box, 4))) best = { c, dx, dy }; }
        if (best) mark = { dx: best.dx, dy: best.dy, lines: text, inside: true, big }; }
    }
    const land = (b) => [0, 1].some((i) => { const [s0, s1] = g.phone ? [W - b.x1, W - b.x0] : [b.y0 - g.top, b.y1 - g.top], edge = [s0, s1].map((s) => (g.phone ? g.top + map.shore[i](s) : g.inset + map.shore[i](s))); const [lo, hi] = g.phone ? [b.y0, b.y1] : [b.x0, b.x1]; return i ? hi + 4 > Math.min(...edge) : lo - 4 < Math.max(...edge); });
    /** A name lies on the water, on one county or across an edge. */
    const across = (b) => new Set([[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1]].map(([x, y]) => ground(x, y))).size > 1;
    /** The chosen company's line runs between a circle and its name. */
    const turn = (ax, ay, bx, by, x, y) => Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax)), parted = (n, b) => { const x = (b.x0 + b.x1) / 2, y = (b.y0 + b.y1) / 2; return band.some((l) => turn(l.x0, l.y0, l.x1, l.y1, n.x, n.y) !== turn(l.x0, l.y0, l.x1, l.y1, x, y) && turn(n.x, n.y, x, y, l.x0, l.y0) !== turn(n.x, n.y, x, y, l.x1, l.y1)); };
    const mid = (b) => { const s = g.phone ? W - (b.x0 + b.x1) / 2 : (b.y0 + b.y1) / 2 - g.top, e = g.phone ? g.top + map.place(s, .5) : g.inset + map.place(s, .5); return g.phone ? b.y0 < e && b.y1 > e : b.x0 < e && b.x1 > e; };
    const label = (these) => { for (const [k, v] of names(these, { width, phone: g.small, circles, solid, bounds: { x0: g.phone ? 5 : g.inset, x1: W - (g.phone ? 5 : g.inset), y0: g.top + 1, y1: g.top + (g.phone ? map.T : map.S) - 1 }, cost: (b, n) => (land(b) ? (n.must ? 20 : 45) : 0) + (across(b) ? (n.must ? 20 : 40) : 0) + (onLine(b, 2) ? 400 : 0) + (mid(b) ? 9 : 0) + (n.id !== me.id && parted(n, b) ? 40 : 0) })) { labels.set(k, v); solid.push(v.b); } };
    // The lines on the water carry their names at their first clear stretch: across them on a wide page, resting on them on a phone.
    const lean = ({ q, name }) => {
      const third = q !== .5; if (third && g.small) return null; const ew = width(name, false, g.small || third ? 13 : 16) / 2, eh = g.small || third ? 8 : 11, half = g.phone ? ew : eh; let at = null;
      for (const [room, rim] of [[5, 8], [1, 3]]) for (let s = half + (g.phone ? rim : 6); !at && s < map.S * (third ? .6 : 1) - half - rim; s += g.phone ? 2 : 3) {
        const [x, y0] = xy(s, map.place(s, q)), rise = [-1, 0, 1].map((d) => xy(s, map.place(s + d * ew, q))[1]);
        for (const y of g.phone ? [Math.min(...rise) - eh - 2, Math.max(...rise) + eh + 2] : [y0]) { const box = { x0: x - ew - room, x1: x + ew + room, y0: y - eh, y1: y + eh }; if (!at && !circles.some((k) => touch(k, box, 2)) && !solid.some((o) => met(o, box, 6)) && !onLine(box, room)) at = { x, y, box, from: g.phone || s > half + 6 ? 0 : s }; }
      }
      if (at) solid.push(at.box); return at;
    };
    const evens = [lean(LEANS[0])];
    // Then the chosen company's name, before any other. Where it could be taken for another's it is left out: the title says it.
    if (mark) labels.set(me.id, mark); else {
      const rail = g.phone ? band.flatMap((l) => { const long = Math.hypot(l.x1 - l.x0, l.y1 - l.y0), out = []; for (let d = me.r + 14; d < Math.min(long - 14, me.r + 60); d += 6) for (const side of [1, -1]) out.push({ x: (l.x1 - l.x0) * d / long, y: (l.y1 - l.y0) * d / long, side, gap: l.w / 2 + 8, dear: 14 + (d - me.r) * .12 + (side < 0 ? 1 : 0) }); return out; }) : [];
      label([{ ...me, r: me.seen ? me.r : VOID, forms: [...lines(me.name).map((t) => [...t, ...(me.n ? [count] : [])]), lines(me.name)[0]].filter((t) => t.length < 4), must: true, rail }]);
    }
    evens.push(...LEANS.slice(1).map(lean));
    for (const n of nameLand(true)) if (!n.off) solid.push(n.box);
    label(circles.filter((k) => k.id !== me.id).sort((a, b) => b.r - a.r).filter((k, i) => k.r >= (g.phone ? 12 : 15) || (i < 7 && k.r > 6)));
    return { me, all, ends, labels, places, evens, agreed };
  }

  /* ---------- drawing one moment ---------- */
  let line = { s: 0, t: 0, ends: [0, 1].map(() => ({ s: 0, t: 0, w: 0, lx: 0, ly: 0 })) }, over = null, run = 0;
  const half = (x, y, r, i) => (g.phone ? `M${x - r} ${y}A${r} ${r} 0 0 ${i ? 0 : 1} ${x + r} ${y}` : `M${x} ${y - r}A${r} ${r} 0 0 ${i ? 1 : 0} ${x} ${y + r}`);
  /** The shade a company casts on the water, a little below it. */
  const sink = (k, x, y, r) => { k.shade.setAttribute("cx", x.toFixed(2)); k.shade.setAttribute("cy", (y + Math.min(5, r * .07 + 1)).toFixed(2)); k.shade.setAttribute("r", r.toFixed(2)); };
  function draw() {
    const at = float(ships);
    for (const k of ships) {
      k.s = at.get(k.id) ?? lane(k); k.t = map.place(k.s, k.q); [k.x, k.y] = xy(k.s, k.t); const r = k.void ? VOID : k.r;
      k.g.setAttribute("transform", `translate(${k.x.toFixed(2)} ${k.y.toFixed(2)})`); k.ring.setAttribute("r", r.toFixed(2)); k.moat.setAttribute("r", (r + 5).toFixed(2)); k.moat.setAttribute("cx", k.x.toFixed(2)); k.moat.setAttribute("cy", k.y.toFixed(2)); k.disc.setAttribute("r", k.r.toFixed(2)); k.disc.setAttribute("cx", k.x.toFixed(2)); k.disc.setAttribute("cy", k.y.toFixed(2)); sink(k, k.x, k.y, r);
      if (k.part) k.arcs.forEach((a, i) => a.setAttribute("d", half(0, 0, r, i)));
    }
    const [cx, cy] = xy(line.s, line.t); knot.setAttribute("cx", cx); knot.setAttribute("cy", cy); knot.setAttribute("r", Math.max(...line.ends.map((e) => e.w)) / 2);
    ropes.forEach((l, i) => { const e = line.ends[i], [x, y] = xy(e.s, e.t); l.setAttribute("x1", cx); l.setAttribute("y1", cy); l.setAttribute("x2", x); l.setAttribute("y2", y); l.style.strokeWidth = e.w.toFixed(2); tips[i].setAttribute("x", e.lx.toFixed(1)); tips[i].setAttribute("y", e.ly.toFixed(1)); });
  }
  const figures = (to, e, from) => tips.forEach((el, i) => { const v = i ? to.me.b : to.me.a, x = to.ends[i]; sides[i].v = mix(from[i], v.share, e); el.classList.toggle("word", !known(v)); el.style.fontSize = `${x.px}px`; el.textContent = known(v) && e < 1 ? figure(sides[i].v, "%", to.agreed.decimals) : x.text; });
  function land() { moving = false; root.classList.remove("moving"); }
  function go(to, quick) {
    const id = ++run, a = ships.map((k) => ({ q: k.n ? k.q : to.all.find((x) => x.id === k.id).q, n: k.n, lane: k.lane ?? home(k.id) })), b = ships.map((k) => { const n = to.all.find((x) => x.id === k.id); return { q: n.n ? n.q : a[ships.indexOf(k)].q, n: n.n, lane: n.lane }; });
    const lead = ships.find((k) => k.id === to.me.id), l0 = structuredClone(line), v0 = sides.map((x) => x.v), c0 = { s: lead.s, t: lead.t }; if (to.me.r === 0) b[ships.indexOf(lead)].q = to.me.q;
    const at = (e) => {
      ships.forEach((k, i) => { k.q = mix(a[i].q, b[i].q, e); k.n = mix(a[i].n, b[i].n, e); k.lane = mix(a[i].lane, b[i].lane, e); k.r = radius(k.n); }); draw();
      line = { s: lead.s + (l0.s - c0.s) * (1 - e), t: lead.t + (l0.t - c0.t) * (1 - e), ends: to.ends.map((x, i) => ({ s: mix(l0.ends[i].s, x.s, e), t: mix(l0.ends[i].t, x.t, e), w: mix(l0.ends[i].w, x.w, e), lx: mix(l0.ends[i].lx, x.lx, e), ly: mix(l0.ends[i].ly, x.ly, e) })) }; draw(); figures(to, e, v0);
    };
    if (quick || still.matches) { at(1); land(); return; }
    moving = true; root.classList.add("moving"); const t0 = performance.now(); at(0);
    requestAnimationFrame(function step(now) { if (id !== run) return; const t = clamp((now - t0) / MOVE, 0, 1); at(t < 1 ? ease(t) : 1); if (t < 1) requestAnimationFrame(step); else land(); });
  }
  /** Once, on opening: each company's members leave the shore they live on and meet where the two shares balance. */
  function arrive(to) {
    const id = ++run, parts = ships.map((k) => { const n = to.all.find((x) => x.id === k.id); return { k, n, twin: n.a.n && n.b.n ? twins.appendChild(svg("circle")) : null }; }), end = structuredClone(line); moving = true; root.classList.add("moving", "arriving");
    return new Promise((done) => { const t0 = performance.now(); (function step(now) {
      if (id !== run) { twins.replaceChildren(); root.classList.remove("arriving"); return done(); } const t = clamp((now - t0) / ARRIVE, 0, 1), e = ease(clamp(t / .82, 0, 1)), grow = Math.min(1, e * 1.25), join = clamp((e - .72) / .28, 0, 1), reach = ease(clamp((t - .62) / .38, 0, 1));
      for (const { k, n, twin } of parts) {
        const lone = n.a.n ? 0 : 1, put = (el, q, m) => { const [x, y] = xy(n.s, map.place(n.s, q)); el.setAttribute("r", radius(m).toFixed(2)); if (el === twin) { el.setAttribute("cx", x); el.setAttribute("cy", y); } else { k.g.setAttribute("transform", `translate(${x} ${y})`); k.disc.setAttribute("cx", x); k.disc.setAttribute("cy", y); k.disc.setAttribute("r", radius(m)); sink(k, x, y, radius(m)); k.arcs.forEach((a, i) => a.setAttribute("d", half(0, 0, radius(m), i))); } };
        put(k.ring, lone ? mix(1, n.q, e) : n.q * e, (lone ? n.b.n : n.a.n) * grow + (twin ? n.b.n * join : 0)); if (twin) put(twin, 1 - (1 - n.q) * e, n.b.n * grow * (1 - join));
      }
      line = { ...end, ends: end.ends.map((x) => ({ s: mix(end.s, x.s, reach), t: mix(end.t, x.t, reach), w: x.w * reach, lx: x.lx, ly: x.ly })) };
      const [cx, cy] = xy(line.s, line.t); knot.setAttribute("cx", cx); knot.setAttribute("cy", cy); knot.setAttribute("r", Math.max(...line.ends.map((x) => x.w)) / 2); ropes.forEach((l, i) => { const x = line.ends[i], [x2, y2] = xy(x.s, x.t); l.setAttribute("x1", cx); l.setAttribute("y1", cy); l.setAttribute("x2", x2); l.setAttribute("y2", y2); l.style.strokeWidth = x.w; });
      if (t < 1) requestAnimationFrame(step); else { twins.replaceChildren(); root.classList.remove("arriving"); line = end; draw(); land(); done(); }
    })(t0); });
  }

  const LAND = (f) => { const p = read().places[blocks.find((b) => b.f === f).side]; return `var(--land${p === f ? "-near" : whole(p) ? "" : "-far"})`; };
  const write = (k, l) => { const on = l.inside ? null : ground(k.lx + l.dx, k.ly + l.dy); k.text.style.stroke = on ? LAND(on) : ""; const step = g.small && !l.big ? 16 : 20; k.text.classList.toggle("big", !!l.big); k.text.replaceChildren(...l.lines.map((t, i) => svg("tspan", { x: l.dx.toFixed(1), y: (l.dy + (i - (l.lines.length - 1) / 2) * step).toFixed(1), class: l.bold && (i < l.lines.length - 1 || !l.count) ? "lead" : null }, t))); };
  function show(quick) {
    root.classList.toggle("quick", !!quick);
    const want = read(), to = aim(want), moved = String(places) !== String(want.places); places = want.places; word.textContent = want.co.name; word.setAttribute("aria-label", `${want.co.name}, choose a company`); hover(null);
    if (moved || first) table.set({ rows: rowsOf(), chosen: want.co.id }); else table.choose(want.co.id);
    for (const k of ships) {
      const l = to.labels.get(k.id), n = to.all.find((x) => x.id === k.id), on = k.id === want.co.id, key = l ? JSON.stringify([l.lines, l.big, l.inside || [l.dx, l.dy]]) : "";
      k.g.classList.toggle("on", on); k.disc.classList.toggle("on", on); k.void = on && !n.n; k.g.classList.toggle("void", k.void); k.g.classList.toggle("out", !!l && !l.inside);
      k.part = [n.a, n.b].some((v) => v.state === "withheld") && n.n > 0; k.g.classList.toggle("part", k.part); [n.a, n.b].forEach((v, i) => k.arcs[i].classList.toggle("withheld", v.state === "withheld"));
      k.moat.classList.toggle("gone", on || !n.crossed); k.named = !!l; k.box = l?.b ?? null; k.g.classList.toggle("stay", !!l && k.key === key); k.key = key; k.seen = n.seen || k.void; for (const x of [k.g, k.disc, k.shade]) x.classList.toggle("gone", !k.seen); k.lx = n.x; k.ly = n.y; if (l) write(k, { ...l, bold: on && !l.inside, count: /members$/.test(l.lines.at(-1)) }); else k.text.replaceChildren();
      k.g.setAttribute("aria-pressed", on); k.g.setAttribute("tabindex", on ? "0" : "-1"); k.g.setAttribute("aria-label", `${k.c.name}, ${n.n ? `${fmt.n(n.n)} members, ` : ""}${[n.a, n.b].map((v, i) => `${placeName(want.places[i])} ${figure(value(v), "%", 1)}`).join(", ")}`);
    }
    evens.forEach((x, i) => { const at = to.evens[i]; x.line.classList.toggle("gone", x.q !== .5 && g.small); x.line.setAttribute("d", path(map.line((s) => map.place(s, x.q), at?.from ?? 0, map.S))); x.text.classList.toggle("gone", !at); if (at) x.text.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`; });
    ropes.forEach((r, i) => r.classList.toggle("withheld", (i ? to.me.b : to.me.a).state === "withheld"));
    // The land the share is counted on is outlined by the line that comes ashore: a whole bank, or one county.
    moors.forEach((m, i) => { const v = i ? to.me.b : to.me.a; m.setAttribute("d", whole(want.places[i]) ? shores[i].getAttribute("d") : blocks.find((b) => b.f === want.places[i]).path.getAttribute("d")); m.classList.toggle("withheld", v.state === "withheld"); m.classList.toggle("gone", v.state === "none"); });
    for (const b of blocks) { const p = want.places[b.side], on = p === b.f; b.path.classList.toggle("on", on); b.path.classList.toggle("far", !on && !whole(p)); b.text.classList.toggle("on", on); b.text.classList.toggle("far", !on && !whole(p)); b.text.classList.toggle("gone", !on && !b.path.matches(":focus, :hover")); b.text.style.stroke = LAND(b.f); b.text.style.transform = `translate(${b.x.toFixed(1)}px, ${b.y.toFixed(1)}px)${b.up ? " rotate(-90deg)" : ""}`; b.path.setAttribute("aria-pressed", on); b.path.setAttribute("aria-label", `${county(b.f)}, ${fmt.n(data.members[b.f])} members`); }
    let used = 0; const plain = (i) => { const v = i ? to.me.b : to.me.a, all = fmt.n(data.total(places[i])); return width(placeName(places[i]), true, 22) + 12 + width(known(v) ? `${fmt.n(v.n)} of ${all} members` : `${GONE[v.state].word}, ${all} members in all`, false, 16) + 8; };
    sides.forEach((x, i) => {
      const p = places[i], v = i ? to.me.b : to.me.a, all = `${fmt.n(data.total(p))} members`, mine = known(v) ? fmt.n(v.n) : GONE[v.state].word, why = v.state === "withheld" ? `, ${counts(v.hid)} of 10 or fewer` : "", rest = known(v) ? ` of ${all}` : `, ${all} in all`, one = document.documentElement.classList.contains("one"), room = g.phone ? W - 2 * g.pad : one ? W - 2 * g.pad - Math.max(used, plain(1 - i)) - 28 : W / 2 - g.pad - 14, name = one ? width(placeName(p), true, 22) + 12 : 0;
      x.counties.textContent = whole(p) ? SHORES[i].counties.map(county).join(", ") : SHORES[i].state;
      x.where.textContent = placeName(p); x.where.setAttribute("aria-label", `${placeName(p)}, choose a place`); const says = name + width(mine + why + rest, false, 16) + 8 < room ? why + rest : !one && why ? why : rest; x.tot.textContent = !one && says === why && why ? all : ""; used = name + width(mine + says, false, 16) + 8; x.base = [h("b", {}, mine), says]; x.of.replaceChildren(...x.base);
      const b = to.ends[i].box, on = ground((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2); tips[i].style.stroke = on ? LAND(on) : to.me.seen && touch({ x: to.me.x, y: to.me.y, r: 1 }, { x0: b.x0 - to.me.r, x1: b.x1 + to.me.r, y0: b.y0 - to.me.r, y1: b.y1 + to.me.r }) && Math.hypot((b.x0 + b.x1) / 2 - to.me.x, (b.y0 + b.y1) / 2 - to.me.y) < to.me.r ? "var(--tint)" : "";
    });
    spread(want.co);
    acts.changed(want.co.id !== START || places.some((p) => !whole(p))); fit(); go(to, quick);
    if (!first) announce(ships.find((k) => k.id === want.co.id).g.getAttribute("aria-label")); first = false; return to;
  }

  /* ---------- touching ---------- */
  function hover(k, listed) {
    if (over === k) return; if (!listed) { const { co } = read(); spread(k?.c ?? co, !!k && k.c !== co); table.point(k?.id ?? null); } if (over) { over.g.classList.remove("over", "tip"); if (!over.named) over.text.replaceChildren(); } over = k; if (!k) return; k.g.classList.add("over"); if (k.named || moving) return;
    const w = width(k.c.name) / 2, a = k.r + 8 + w, free = (dx) => { const b = { x0: k.x + dx - w, x1: k.x + dx + w, y0: k.y - 9, y1: k.y + 9 }; return (b.x0 < 6 || b.x1 > W - 6 ? 1e4 : 0) + ships.filter((o) => o !== k && o.seen && touch(o, b, 2)).length; };
    if (!fleet.contains(document.activeElement)) fleet.append(k.g); k.g.classList.add("tip"); k.lx = k.x; k.ly = k.y; write(k, { lines: [k.c.name], dx: free(a) <= free(-a) ? a : -a, dy: 0 });
  }
  /** The company under the finger, or the nearest one within reach of it. */
  const near = (e, least) => { const r = root.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; let best = null; for (const k of ships) { if (!k.seen) continue; const d = Math.hypot(k.x - x, k.y - y) - k.r, reach = Math.max(least === 20 ? 14 : 5, least - k.r); if (d < reach && (!best || d < best.d)) best = { k, d }; }
    // A company's name answers as its circle does.
    if (best?.d < 0 || moving) return best?.k ?? null; const pad = least === 20 ? 10 : 4; return ships.find((k) => k.seen && k.box && x > k.box.x0 - pad && x < k.box.x1 + pad && y > k.box.y0 - pad && y < k.box.y1 + pad) ?? best?.k ?? null; };
  const beneath = (e) => { const k = near(e, e.pointerType === "touch" ? 20 : 12), p = e.target.closest?.(".block"); return k ?? blocks.find((x) => x.path === p) ?? null; }; let down = null;
  const lift = (b) => { for (const x of blocks) { x.text.classList.toggle("gone", b !== x && places[x.side] !== x.f); x.path.classList.toggle("over", x === b); x.text.classList.toggle("over", x === b); } };
  root.addEventListener("pointermove", (e) => { if (e.pointerType === "touch") return; const o = beneath(e); hover(o?.g ? o : null); lift(o?.f ? o : null); root.style.cursor = o ? "pointer" : ""; });
  root.addEventListener("pointerleave", () => { hover(null); lift(null); });
  root.addEventListener("pointerdown", (e) => { down = { on: beneath(e), x: e.clientX, y: e.clientY }; });
  // A press counts only where it began. Dragging from one circle to another chooses nothing.
  root.addEventListener("click", (e) => { const o = beneath(e), d = down; down = null; if (!o || (d && (d.on !== o || Math.hypot(d.x - e.clientX, d.y - e.clientY) > 12))) return; if (o.g) pick(o.id); else press(o); });
  const STEP = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const nearest = (from, all, [dx, dy]) => { let best = null; for (const k of all) { const x = k.x - from.x, y = k.y - from.y, f = x * dx + y * dy, side = Math.abs(x * dy - y * dx); if (k === from || f < 1) continue; const cost = f + side * 2 + (side > f * 1.8 ? 1e4 : 0); if (!best || cost < best.cost) best = { k, cost }; } return best?.k; };
  root.addEventListener("keydown", (e) => {
    const k = ships.find((x) => x.g === e.target), b = blocks.find((x) => x.path === e.target); if (!k && !b) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (k) pick(k.id); else press(b); }
    if (STEP[e.key]) { e.preventDefault(); const to = k ? nearest(k, ships.filter((x) => x.seen), STEP[e.key]) : nearest(b, blocks, STEP[e.key]); (to?.g ?? to?.path)?.focus(); }
  });
  // Heard on the page, not on the drawing's groups: a group that listens for focus becomes a stop for the Tab key.
  app.addEventListener("focusin", (e) => { const seen = e.target.matches(":focus-visible"), b = blocks.find((x) => x.path === e.target), k = ships.find((x) => x.g === e.target); focus.setAttribute("d", b && seen ? b.path.getAttribute("d") : ""); if (k && seen) hover(k); });
  app.addEventListener("focusout", (e) => { focus.setAttribute("d", ""); if (fleet.contains(e.target)) hover(null); });

  /* ---------- things that open ---------- */
  const picker = h("div", { class: "list", role: "listbox" }); let rows = [], choice = () => {}, cursor = 0, typed = "", when = 0;
  const mark = (i, scroll = true) => { cursor = clamp(i, 0, rows.length - 1); rows.forEach((r, j) => r.el.classList.toggle("k-at", j === cursor)); picker.setAttribute("aria-activedescendant", rows[cursor].el.id); if (scroll) rows[cursor].el.scrollIntoView({ block: "nearest" }); };
  /** The places on one shore. The counties add up to the shore, for all members, for the company's and for the counts withheld. */
  function choosePlace(i) {
    const { co } = read(), by = sides[i].where, all = [SHORES[i].code, ...[...SHORES[i].counties].sort((a, b) => county(a).localeCompare(county(b)))], cell = (v) => h("span", { class: v?.gap ? "word" : null }, v?.gap ? v.word : v), now = places[i];
    rows = all.map((p) => { const v = data.share(co, p), go = () => settle(i, p); return { id: p, name: placeName(p), go, el: h("div", { class: `k-row${whole(p) ? " all" : ""}`, role: "option", id: `row-${p}`, "data-id": p, "aria-selected": String(p === now), onclick: () => { closeSheet(true); go(); }, onpointermove: () => mark(all.indexOf(p), false) }, h("span", {}, placeName(p)), cell(fmt.n(data.total(p))), cell(v.n ? fmt.n(v.n) : GONE[v.state]), cell(known(v) ? figure(v.share, "%", 1) : ""), cell(fmt.n(v.hid))) }; }); choice = () => { const r = rows[cursor]; closeSheet(true); r.go(); };
    picker.setAttribute("aria-label", "Place"); typed = "";
    picker.replaceChildren(h("div", { class: "k-row heads", "aria-hidden": "true" }, h("span"), h("span", {}, "All members"), h("span", { class: "co-head" }, g.small ? "Chosen company" : co.name.replace(/([a-z])([A-Z])/g, "$1\u200b$2")), h("span", { class: "co-head" }, "Share"), h("span", {}, "Counts withheld")), ...rows.map((r) => r.el), h("p", { class: "sums" }, `Medicare’s own total for ${placeName(now)} is ${fmt.n(data.official(now))} members. Its plan counts add up to ${fmt.n(data.total(now))}, with ${fmt.n(data.cells(now))} counts of 10 or fewer withheld across all companies.`));
    if (openSheet(by, picker, { below: sides[i].el, align: i ? "end" : "start", focus: picker, keys: false })) mark(all.indexOf(now));
  }
  sides.forEach((x, i) => x.where.addEventListener("click", () => choosePlace(i)));
  word.addEventListener("click", () => { closeSheet(); table.toggle(word); });
  picker.addEventListener("keydown", (e) => {
    const to = { ArrowDown: cursor + 1, ArrowUp: cursor - 1, Home: 0, End: 99, PageDown: cursor + 8, PageUp: cursor - 8 }[e.key], typing = typed && Date.now() - when < 1200;
    if (to !== undefined) { e.preventDefault(); mark(to); } else if (e.key === "Enter" || (e.key === " " && !typing)) { e.preventDefault(); choice(); }
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); typed = typing ? typed + e.key : e.key; when = Date.now(); const i = rows.findIndex((c) => c.name.toLowerCase().startsWith(typed.toLowerCase())); if (i >= 0) mark(i); }
  });

  // A closed list holds no search, so the download is never cut short by words nobody can see.
  table.onopen = (is) => { const seek = table.el.querySelector("input"); if (!is && seek.value) { seek.value = ""; seek.dispatchEvent(new Event("input")); } state.set({ list: is }, { replace: true }); };
  const ordered = () => setTimeout(() => { const now = table.order.join("."); if (now !== state.value.sort) state.set({ sort: now }, { replace: true }); }); addEventListener("click", ordered);
  root.classList.add("arriving"); measure(); if (state.value.list) { table.set({ rows: rowsOf(), chosen: read().co.id }); table.open(acts.list, { quiet: true }); measure(); } const opening = show(true);
  state.subscribe((v, changed) => {
    if (changed && changed.every((k) => k === "list" || k === "sort")) return; closeSheet();
    if (v.sort !== table.order.join(".")) table.set({ sort: v.sort.split(".") }); if (v.list !== table.isOpen) { if (v.list) table.open(acts.list, { quiet: true }); else table.close(); } show();
  });
  if (!still.matches) { await arrive(opening); await new Promise((done) => setTimeout(done, 160)); } root.classList.remove("arriving");
  new ResizeObserver(() => { if (app.clientWidth === W && document.body.clientHeight === tall) return; closeSheet(); measure(); show(true); }).observe(document.body);
  ready();
} catch (e) { fail(e); }
