// The data commons explorer. One selection (a measure, an optional second measure, a county and a
// period) drives every chart on the page. Values come from the commons API as the publisher gives them.
(() => {
  const root = document.getElementById("commons-explorer");
  const source = document.getElementById("commons-explorer-data");
  if (!root || !source) return;
  const data = JSON.parse(source.textContent);
  const counties = data.counties;
  const short = { Philadelphia: "Phila.", Montgomery: "Montg.", Gloucester: "Glouc.", Burlington: "Burl." };
  const charts = ["rank", "relate", "time", "profile", "grid"];
  const esc = (text) => String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const part = (name) => root.querySelector(".cx-" + name);

  // Filled by one request: every measure with its values, as period -> county FIPS -> value.
  const measures = new Map();
  const values = new Map();

  const periodsOf = (id) => Object.keys(values.get(id) ?? {}).sort();
  function bestPeriod(id) {
    const all = values.get(id) ?? {};
    let best = null, most = 0;
    for (const period of periodsOf(id)) {
      const n = Object.keys(all[period]).length;
      if (n >= most) { most = n; best = period; }
    }
    return best;
  }
  /** One value per county for a measure, at the chosen period when the measure has it. */
  function slice(id, period) {
    const all = values.get(id) ?? {};
    const at = period != null && Object.hasOwn(all, period) ? period : bestPeriod(id);
    return { period: at, by: at == null ? {} : all[at] };
  }
  const extent = (by) => {
    const list = Object.values(by);
    return list.length ? [Math.min(...list), Math.max(...list)] : [0, 0];
  };
  const tone = (v, [low, high]) => v == null ? 0 : high === low ? 3 : 1 + Math.min(3, Math.floor(((v - low) / (high - low)) * 4));
  const place = (v, [low, high]) => high === low ? 50 : 4 + 92 * (v - low) / (high - low);

  const unit = (m) => m.displayUnit ?? m.unit;
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  // A 12-month window reads "Jun 2025 to May 2026". A period the publisher has not finished counting says so.
  function periodName(p) {
    const w = /^(\d{4})-(\d\d)-\d\d\/(\d{4})-(\d\d)-\d\d$/.exec(p ?? "");
    return w ? `${monthNames[Number(w[2]) - 1]} ${w[1]} to ${monthNames[Number(w[4]) - 1]} ${w[3]}` : p;
  }
  const edge = (p) => p.includes("/") ? periodName(p).split(" to ")[1] : p.slice(0, 10);
  const periodText = (m, p) => p == null ? p : periodName(p) + (m?.preliminary?.includes(p) ? " (preliminary)" : "");
  const years = (m, period) => periodText(m, period) || m.sourceYears;
  const sourceDate = (m, period) => [m.source, years(m, period) || "Period not stated"].join(" · ");
  function caption(m, period) {
    const u = unit(m);
    return [years(m, period) || "Period not stated", !u ? "Unit not stated" : !["%", "$", "USD", "years"].includes(u) && u,
      m.rules?.scope === "death-occurrence" && "by county of death", m.modelEstimate && "model estimate", m.rangeKind === "calculated" && "calculated"].filter(Boolean).join(" · ");
  }
  const precise = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 15 });
  function format(v, m, full = false, includeUnit = true) {
    if (v == null) return "–";
    v = m.factor === 100_000 ? Math.round(v * 1_000_000) / 10 : v * (m.factor ?? 1);
    const size = Math.abs(v);
    const digits = size >= 1000 ? 0 : size >= 10 ? 1 : 2;
    const text = full ? precise.format(v)
      : size >= 1e6 ? (v / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 }) + "M"
      : size >= 1 ? v.toLocaleString("en-US", { maximumFractionDigits: digits })
      : v.toLocaleString("en-US", { maximumSignificantDigits: 3 });
    const u = unit(m);
    if (full && m.id === "county-health-rankings-2025/v124" && (v === 0 || v === 1)) return v ? "Violation" : "No violation";
    if (m.money || u === "$" || u === "USD") return "$" + text;
    if (u === "%") return text + "%";
    return u && (u === "years" || (full && includeUnit)) ? text + " " + u : text;
  }

  // Selection --------------------------------------------------------------------------------
  const url = new URLSearchParams(location.search);
  const state = { a: null, b: null, county: "42101", right: null, chart: "rank", subject: null,
    period: null, full: false, find: "" };
  // Keep the same observations when the reader swaps a series and a single-year measure.
  const supportsPeriod = (period) => [state.a, state.b].some((id) => id && periodsOf(id).includes(period));
  const trendChoices = () => [state.a, state.b].filter(id => id && periodsOf(id).length > 1 && !measures.get(id).rules?.trend);
  function timeline() {
    if (state.chart === "time") {
      const choices = trendChoices();
      return choices.find(id => id === state.trend) ?? choices.find(id => periodsOf(id).includes(state.period)) ?? choices[0] ?? state.a;
    }
    const first = periodsOf(state.a);
    if (state.b && (first.length < 2 || (state.period && !first.includes(state.period)))) {
      const second = periodsOf(state.b);
      if (second.length > 1 || second.includes(state.period)) return state.b;
    }
    return state.a;
  }
  function begin(catalog) {
    data.measures = catalog.measures;
    data.subjects = catalog.subjects;
    for (const m of catalog.measures) { measures.set(m.id, m); values.set(m.id, m.periods); }
    select(url);
    // A question stays only while the commons holds its measures.
    for (const link of root.querySelectorAll(".cx-questions a")) {
      const asked = new URL(link.href).searchParams;
      link.parentElement.hidden = ["a", "b"].some((key) => asked.has(key) && !measures.has(asked.get(key)))
        || (asked.has("period") && !periodsOf(asked.get("a")).includes(asked.get("period")));
    }
  }

  /** Reads a selection from an address: this page's own, or a question's. */
  let unavailable = "";
  function select(url) {
    const catalog = data;
    const pick = (id) => id && measures.has(id) ? id : null;
    state.period = url.get("period");
    state.full = url.get("full") === "1";
    state.a = pick(url.get("a")) ?? catalog.measures.find((m) => /^Life Expectancy$/.test(m.label))?.id ?? catalog.measures[0]?.id ?? null;
    state.b = pick(url.get("b"));
    if (state.b === state.a) state.b = null;
    // A saved address must never silently substitute another measure or reporting period.
    const knownCounty = (key) => counties.some((c) => c.fips === url.get(key));
    unavailable = ["a", "b"].some((key) => url.has(key) && !pick(url.get(key))) ? "measure"
      : state.period && !supportsPeriod(state.period) ? "reporting period"
      : ["county", "right"].some((key) => url.has(key) && !knownCounty(key)) ? "county" : "";
    const reported = slice(state.a, state.period).by;
    state.county = knownCounty("county") ? url.get("county")
      : reported["42101"] != null ? "42101" : Object.keys(reported)[0] ?? "42101";
    state.right = knownCounty("right") ? url.get("right") : null;
    state.chart = charts.includes(url.get("chart")) ? url.get("chart") : state.b ? "relate" : "rank";
    state.trend = url.get("trend");
    state.find = url.get("find") ?? "";
    state.subject = catalog.subjects.some((s) => s.id === url.get("subject")) ? url.get("subject") : measures.get(state.a)?.subject ?? catalog.subjects[0]?.id;
  }

  // The page keeps its plain address until the reader changes something.
  let opened = !location.search;
  function selection() {
    const next = new URLSearchParams({ view: "explore" });
    for (const key of ["a", "b", "county", "right", "chart", "subject", "period", "find"]) if (state[key]) next.set(key, state[key]);
    if (state.chart === "profile" && state.full) next.set("full", "1");
    if (state.chart === "time" && trendChoices().length) next.set("trend", timeline());
    return next;
  }
  function remember() {
    if (opened) { opened = false; return; }
    history.replaceState(null, "", location.pathname + "?" + selection() + (location.hash || ""));
  }

  // The paired view exposes the reviewed series only. Forward the original second county too.
  function comparisonUrl(m) {
    const params = new URLSearchParams({ view: "comparisons", left: state.county });
    if (state.right && state.right !== state.county) params.set("right", state.right);
    if (m.id.startsWith("series:")) {
      params.set("compare", m.id.slice(7));
      params.set("year", slice(m.id, state.period).period);
    }
    params.set("from_explorer", selection().toString());
    return "/discover/data?" + params;
  }

  const shown = () => {
    const words = state.find.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return words.length
      ? data.measures.filter((m) => words.every((word) => m.label.toLowerCase().includes(word))).slice(0, 48)
      : data.measures.filter((m) => m.subject === state.subject);
  };

  // Drawing ----------------------------------------------------------------------------------
  const shapes = `<svg class="cx-defs" aria-hidden="true" width="0" height="0"><defs>${counties.map((c) => `<path id="cx-shape-${c.fips}" d="${c.path}" fill-rule="evenodd"/>`).join("")}</defs></svg>`;
  const countyName = (fips) => counties.find((c) => c.fips === fips)?.name ?? "";
  const countyFull = (fips) => counties.find((c) => c.fips === fips)?.full ?? "";

  function map(id, hue) {
    const m = measures.get(id);
    const { period, by } = slice(id, state.period);
    const range = extent(by);
    const order = [...counties].sort((x, y) => Number(x.fips === state.county) - Number(y.fips === state.county));
    const paths = order.map((c) => {
      const v = by[c.fips];
      const tip = `${c.full}\n${format(v, m, true)}`;
      return `<g data-map="${hue}" data-tone="${tone(v, range)}" data-county="${c.fips}" data-tip="${esc(tip)}" role="button" tabindex="0" aria-label="${esc(c.full + ", " + format(v, m, true))}" aria-pressed="${c.fips === state.county}"${c.fips === state.county ? ' class="on"' : ""}><use href="#cx-shape-${c.fips}"/></g>`;
    }).join("");
    const labels = counties.map((c) => {
      const v = by[c.fips];
      return `<text class="cx-map-label" data-shade="${tone(v, range)}" x="${c.x}" y="${c.y}"><tspan x="${c.x}" dy="-.2em">${esc(short[c.name] ?? c.name)}</tspan><tspan class="cx-map-value" x="${c.x}" dy="1.15em">${esc(format(v, m))}</tspan></text>`;
    }).join("");
    const key = Object.keys(by).length
      ? `<div class="cx-scale" aria-hidden="true"><span>${esc(format(range[0], m))}</span><i data-tone="1"></i><i data-tone="2"></i><i data-tone="3"></i><i data-tone="4"></i><span>${esc(format(range[1], m))}</span></div>`
      : `<p class="cx-wait">No county values</p>`;
    const n = Object.keys(by).length;
    const coverage = n < counties.length ? `<p class="cx-coverage">${n} of ${counties.length} counties reporting</p>` : "";
    const action = hue === "b"
      ? `<button type="button" data-clear="b" aria-label="Remove ${esc(m.label)}">×</button>`
      : '<button type="button" data-swap aria-label="Swap the two measures" title="Swap">⇄</button>';
    const info = caption(m, period);
    const title = state.b ? `<figcaption><span>${esc(m.label)} <small>${esc(info)}</small></span>${action}</figcaption>` : "";
    return `<figure class="cx-map cx-hue-${hue}">${title}<svg viewBox="${data.viewBox}" role="group" aria-label="${esc(m.label + ", " + info + ", by county")}"><g class="cx-map-shapes">${paths}</g><g aria-hidden="true">${labels}</g></svg>${key}${coverage}</figure>`;
  }

  function miniMap(by) {
    const range = extent(by);
    return `<svg viewBox="${data.viewBox}" aria-hidden="true">${counties.map((c) => `<use href="#cx-shape-${c.fips}" data-tone="${tone(by[c.fips], range)}"/>`).join("")}</svg>`;
  }

  const overlaps = (x, y) => Boolean(x && y && x[0] <= y[1] && y[0] <= x[1]);
  function rank() {
    const a = measures.get(state.a), selected = state.b ? measures.get(state.b) : null;
    const limit = associationLimit(a, selected);
    const b = limit ? null : selected;
    const left = slice(a.id, state.period), right = b ? slice(b.id, state.period) : null;
    // Ranges are drawn for one measure. Equal values share a rank and are listed by name, not in an order.
    const spans = b ? {} : a.ranges?.[left.period] ?? {};
    const any = Object.keys(spans).length > 0;
    const ra = extent(Object.assign({}, left.by, ...Object.entries(spans).flatMap(([fips, [lo, hi]]) => [{ [fips + "lo"]: lo, [fips + "hi"]: hi }])));
    const rb = right ? extent(right.by) : null;
    const rows = [...counties].sort((x, y) => (left.by[y.fips] ?? -Infinity) - (left.by[x.fips] ?? -Infinity) || x.name.localeCompare(y.name));
    const reported = rows.filter((c) => left.by[c.fips] != null);
    const first = (c) => reported.findIndex((o) => left.by[o.fips] === left.by[c.fips]) + 1;
    const tied = (c) => reported.filter((o) => left.by[o.fips] === left.by[c.fips]).length > 1;
    const near = (c) => {
      const i = reported.indexOf(c);
      return [reported[i - 1], reported[i + 1]].find((o) => o && overlaps(spans[c.fips], spans[o.fips]));
    };
    const key = b ? "" : !any ? "No range published" : a.rangeKind === "calculated" ? "Bar: range calculated from the published margins · ≈ overlaps the next higher or lower estimate" : "Bar: published range · ≈ overlaps the next higher or lower estimate";
    const axis = !b && ra[0] !== ra[1]
      ? `<div class="cx-axis-rank" aria-hidden="true"><span>County</span><span><b>${esc(format(ra[0], a))}</b><b>${esc(format(ra[1], a))}</b></span><span>Value</span></div>` : "";
    const notice = limit ? `<p class="cx-note cx-withheld">${esc(limit)} Ranking shows ${esc(a.label)} only.</p>` : "";
    return `${notice}${axis}${key ? `<p class="cx-rank-key">${esc(key)}</p>` : ""}<ol class="cx-rank">${rows.map((c) => {
      const va = left.by[c.fips], vb = right?.by[c.fips], span = spans[c.fips], other = va == null ? null : near(c);
      const bar = span ? `<i class="cx-range" style="left:${place(span[0], ra)}%;width:${Math.max(.8, place(span[1], ra) - place(span[0], ra))}%"></i>` : "";
      const note = b || va == null ? "" : span
        ? `<small>${esc(format(span[0], a).replace(/ years$/, ""))}–${esc(format(span[1], a))}${other ? ` <span class="cx-near" aria-hidden="true">≈</span><span class="sr-only"> overlaps ${esc(other.full)}</span>` : ""}</small>`
        : any ? "<small>no range published</small>" : "";
      return `<li><button type="button" data-county="${c.fips}"${c.fips === state.county ? ' aria-pressed="true"' : ' aria-pressed="false"'}>
        <span class="cx-rank-name">${va == null ? "" : `<b class="cx-no">${first(c)}${tied(c) ? "=" : ""}</b> `}${esc(c.name)}<small>County, ${esc(c.full.slice(-2))}</small></span>
        <span class="cx-track">${bar}${va == null ? "" : `<i class="cx-dot cx-dot-a" style="left:${place(va, ra)}%"></i>`}${vb == null ? "" : `<i class="cx-dot cx-dot-b" style="left:${place(vb, rb)}%"></i>`}</span>
        <span class="cx-rank-value"><b>${esc(format(va, a))}</b>${b ? `<em>${esc(format(vb, b))}</em>` : note}</span></button></li>`;
    }).join("")}</ol>${b ? '<p class="cx-note">Separate scales for each measure.</p>' : ""}`;
  }

  // Keep a small cross-section of familiar measures in reach as the catalog grows.
  const highlights = [
    "county-health-rankings-2025/v147", "cdc-fu4u-a9bh/disability-ageadjprv", "series:income-per-person",
    "cdc-fu4u-a9bh/sleep-ageadjprv", "series:health-care-jobs", "county-health-rankings-2025/v060",
    "series:business-applications", "series:health-care-pay",
  ];
  function representative(rows) {
    const ids = new Map(rows.map((m) => [m.id, m]));
    const picks = [state.a, ...highlights].map((id) => ids.get(id)).filter(Boolean);
    // Fall back to the first available measure in each uncovered subject.
    for (const s of data.subjects) {
      if (!picks.some((m) => m.subject === s.id)) {
        const next = rows.find((m) => m.subject === s.id);
        if (next) picks.push(next);
      }
    }
    return [...new Set([...picks, ...rows])];
  }

  function choices(search = "") {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const left = slice(state.a, state.period).by;
    const rows = data.measures.filter((m) => {
      if (m.id === state.a || !words.every((word) => m.label.toLowerCase().includes(word))) return false;
      const right = slice(m.id, state.period).by;
      return counties.filter((c) => left[c.fips] != null && right[c.fips] != null).length >= 3;
    });
    if (!rows.length) return '<p class="cx-note">No matching measure shares at least three counties.</p>';
    const options = (list) => list.map((m) => `<button type="button" data-b="${esc(m.id)}"><span>${esc(m.label)}</span><small>${esc(sourceDate(m, slice(m.id, state.period).period))}</small></button>`).join("");
    if (words.length) return options(rows);
    const recommended = representative(rows).slice(0, 3);
    const rest = rows.filter((m) => !recommended.includes(m));
    return options(recommended) + (rest.length ? `<details><summary>More measures (${rest.length})</summary>${options(rest)}</details>` : "");
  }

  function picker() {
    return `<div class="cx-picker"><h2>Add another measure</h2>
      <label><span class="sr-only">Find a second measure</span><input type="search" placeholder="Search measures" aria-controls="cx-choices"></label>
      <div class="cx-choices" id="cx-choices">${choices()}</div></div>`;
  }

  // Pair the scatterplot with exact values. The same county selects the point and both maps.
  function countyTable(a, b) {
    const header = (m) => esc(m.label) + (m.sourceYears ? `<small> ${esc(caption(m, slice(m.id, state.period).period))}</small>` : "");
    const cell = (v, m) => format(v, m, true, !m.sourceYears);
    const left = slice(a.id, state.period).by, right = slice(b.id, state.period).by;
    const row = (c) => `<tr><th scope="row"><button type="button" data-county="${c.fips}" aria-pressed="${c.fips === state.county}">${esc(c.name)}</button></th>
      <td>${esc(cell(left[c.fips], a))}</td><td>${esc(cell(right[c.fips], b))}</td></tr>`;
    return `<table><caption class="sr-only">Values by county for the two selected measures</caption>
      <thead><tr><th scope="col">County</th><th scope="col">${header(a)}</th><th scope="col">${header(b)}</th></tr></thead>
      <tbody>${counties.map(row).join("")}</tbody></table>`;
  }

  function associationLimit(a, b) {
    if (!b) return null;
    return a.rules?.withheldAssociations?.[b.id] || b.rules?.withheldAssociations?.[a.id];
  }

  function relate() {
    if (!state.b) return picker();
    const a = measures.get(state.a), b = measures.get(state.b);
    const limit = associationLimit(a, b);
    if (limit) return `<p class="cx-note cx-withheld">${esc(limit)}</p>${picker()}`;
    if (a.rules?.areal === false || b.rules?.areal === false) return `<p class="cx-note cx-withheld">These measures are not compared. Facility and organization figures are not values for the counties they sit in.</p>${picker()}`;
    const left = slice(a.id, state.period), right = slice(b.id, state.period);
    const ya = left.by, xb = right.by;
    const points = counties.filter((c) => ya[c.fips] != null && xb[c.fips] != null).map((c) => ({ c, x: xb[c.fips], y: ya[c.fips] }));
    if (points.length < 3) return `<p class="cx-note">These measures share fewer than three counties. Choose a different second measure.</p>${picker()}`;
    part("pairs").innerHTML = countyTable(a, b);
    const reading = (m, result, hue) => `<div class="cx-reading-${hue}"><dt>${esc(m.label)}</dt>
      <dd>${result.by[state.county] == null ? "No value" : esc(format(result.by[state.county], m, true, !m.sourceYears))}</dd></div>`;
    const readout = `<div class="cx-summary" aria-live="polite"><h2>${esc(countyFull(state.county))}</h2>
      <dl>${reading(a, left, "a")}${reading(b, right, "b")}</dl></div>`;
    const W = 440, H = 330, L = 79, R = 16, T = 26, B = 44;
    const rx = extent(Object.fromEntries(points.map((p) => [p.c.fips, p.x]))), ry = extent(Object.fromEntries(points.map((p) => [p.c.fips, p.y])));
    const px = (v) => L + (rx[1] === rx[0] ? .5 : (v - rx[0]) / (rx[1] - rx[0])) * (W - L - R - 20) + 10;
    const py = (v) => H - B - (ry[1] === ry[0] ? .5 : (v - ry[0]) / (ry[1] - ry[0])) * (H - T - B - 20) - 10;
    // Least-squares line across the counties plotted.
    const n = points.length, mx = points.reduce((s, p) => s + p.x, 0) / n, my = points.reduce((s, p) => s + p.y, 0) / n;
    const sxx = points.reduce((s, p) => s + (p.x - mx) ** 2, 0), sxy = points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0);
    const fit = sxx ? (x) => my + (sxy / sxx) * (x - mx) : null;
    const line = fit ? `<clipPath id="cx-plot"><rect x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}"/></clipPath>
      <line class="cx-fit" clip-path="url(#cx-plot)" x1="${px(rx[0])}" y1="${py(fit(rx[0]))}" x2="${px(rx[1])}" y2="${py(fit(rx[1]))}"/>` : "";
    // A name is drawn only where it clears every dot and the names already placed; the selected county goes first.
    const boxes = points.map((p) => ({ x0: px(p.x) - 8, x1: px(p.x) + 8, y0: py(p.y) - 8, y1: py(p.y) + 8, of: p.c.fips }));
    const named = new Map();
    for (const p of [...points].sort((p, q) => Number(q.c.fips === state.county) - Number(p.c.fips === state.county))) {
      const x = px(p.x), y = py(p.y), width = (short[p.c.name] ?? p.c.name).length * 8.8 + 6;
      for (const flip of x > W - 110 ? [true, false] : [false, true]) {
        const box = { x0: flip ? x - 13 - width : x + 11, x1: flip ? x - 11 : x + 13 + width, y0: y - 8, y1: y + 8, of: p.c.fips };
        const clear = box.x0 > L && box.x1 < W && boxes.every((other) => other.of === box.of || box.x1 < other.x0 || box.x0 > other.x1 || box.y1 < other.y0 || box.y0 > other.y1);
        if (clear || p.c.fips === state.county) { named.set(p.c.fips, flip); boxes.push(box); break; }
      }
    }
    const dots = [...points].sort((p, q) => Number(p.c.fips === state.county) - Number(q.c.fips === state.county)).map((p) => {
      const on = p.c.fips === state.county, x = px(p.x), y = py(p.y), flip = named.get(p.c.fips);
      return `<g data-county="${p.c.fips}" role="button" tabindex="0" aria-pressed="${on}" aria-label="${esc(`${p.c.full}: ${a.label} ${format(p.y, a, true)}, ${b.label} ${format(p.x, b, true)}`)}" data-tip="${esc(`${p.c.name} County\n${a.label}: ${format(p.y, a, true)}\n${b.label}: ${format(p.x, b, true)}`)}"${on ? ' class="on"' : ""}>
        <circle cx="${x}" cy="${y}" r="${on ? 9 : 6.5}"/>${named.has(p.c.fips) ? `<text x="${x + (flip ? -13 : 13)}" y="${y + 4}" text-anchor="${flip ? "end" : "start"}">${esc(short[p.c.name] ?? p.c.name)}</text>` : ""}</g>`;
    }).join("");
    // The map and table retain the full label. Keep short axis names intact.
    const axisLabel = (label) => {
      if (label.length <= 32) return label;
      const short = label.replace(/ among adults (?=\(age-adjusted\)$)/i, " ");
      if (short.length <= 32) return short;
      const prefix = short.slice(0, 31);
      return (prefix.replace(/\s+\S*$/, "") || prefix) + "…";
    };
    const occurrence = [a, b].find((m) => m.rules?.scope === "death-occurrence");
    const caveat = occurrence ? ` · ${esc(occurrence.source)} counts deaths where people died, including visitors. The pattern compares counties and cannot show residents’ risk.` : "";
    return `${readout}<svg class="cx-scatter" viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(a.label + " against " + b.label + ", one dot per county")}">
      <line class="cx-axis" x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}"/><line class="cx-axis" x1="${L}" y1="${T}" x2="${L}" y2="${H - B}"/>
      <text class="cx-axis-a" x="${L - 6}" y="14">↑ ${esc(axisLabel(a.label))}</text><text class="cx-axis-b" x="${W - R}" y="${H - 8}" text-anchor="end">${esc(axisLabel(b.label))} →</text>
      <text class="cx-tick" x="${L - 6}" y="${py(ry[1]) + 4}" text-anchor="end">${esc(format(ry[1], a))}</text><text class="cx-tick" x="${L - 6}" y="${py(ry[0]) + 4}" text-anchor="end">${esc(format(ry[0], a))}</text>
      <text class="cx-tick" x="${px(rx[0])}" y="${H - B + 16}" text-anchor="start">${esc(format(rx[0], b))}</text><text class="cx-tick" x="${px(rx[1])}" y="${H - B + 16}" text-anchor="end">${rx[0] === rx[1] ? "" : esc(format(rx[1], b))}</text>
      ${line}${dots}</svg><p class="cx-note">${n} counties${fit ? "" : " · Same horizontal value"}${years(a, left.period) && years(b, right.period) && years(a, left.period) !== years(b, right.period) ? " · Different reporting periods" : ""}${a.rules?.counts !== b.rules?.counts ? " · Counts depend on population size" : ""}${caveat}</p>`;
  }

  function trendSummary(m, periods, all) {
    const first = periods[0], last = periods.at(-1);
    const start = all[first][state.county], end = all[last][state.county];
    const endpoint = (p, v) => `<div><dt>${esc(periodText(m, p))}</dt><dd>${v == null ? "No value" : esc(format(v, m, true))}</dd></div>`;
    let change = "Unavailable";
    if (start != null && end != null) {
      const diff = end - start;
      const sign = diff > 0 ? "+" : diff < 0 ? "−" : "";
      const absolute = format(Math.abs(diff), m, true).replace(/%$/, " percentage points");
      change = sign + absolute;
      if (start > 0) {
        const percent = (100 * Math.abs(diff) / start).toLocaleString("en-US", { maximumSignificantDigits: 3 });
        change += ` (${sign}${percent}%)`;
      }
    }
    return `<div class="cx-summary" aria-live="polite"><h2>${esc(countyFull(state.county))}</h2>
      <dl>${endpoint(first, start)}${endpoint(last, end)}<div><dt>Change</dt><dd>${esc(change)}</dd></div></dl>${m.rules?.trendNote ? `<p class="cx-note">${esc(m.rules.trendNote)}</p>` : ""}</div>`;
  }

  function time() {
    const a = measures.get(timeline());
    const periods = periodsOf(a.id);
    const trends = () => representative(data.measures.filter((m) => periodsOf(m.id).length > 1 && !m.rules?.trend)).slice(0, 3);
    if (a.rules?.trend && periods.length > 1) {
      const series = trends();
      return `<p class="cx-note cx-withheld">Change over time is not shown. ${esc(a.rules.trend)}</p>${series.length ? `<div class="cx-picker"><h2>Explore a trend</h2><div class="cx-choices">${series.map((m) => `<button type="button" data-a="${esc(m.id)}">${esc(m.label)}</button>`).join("")}</div></div>` : ""}`;
    }
    if (periods.length < 2) {
      const series = trends();
      return `<p class="cx-note">Only one period is available for this measure.</p>${series.length ? `<div class="cx-picker"><h2>Explore a trend</h2><div class="cx-choices">${series.map((m) => `<button type="button" data-a="${esc(m.id)}">${esc(m.label)}</button>`).join("")}</div></div>` : ""}`;
    }
    const all = values.get(a.id);
    const W = 440, H = 320, L = 78, R = 80, T = 14, B = 30;
    const every = periods.flatMap((p) => Object.values(all[p]));
    const low = Math.min(...every), high = Math.max(...every);
    // A 12-month window sits at the year it ends in.
    const years = periods.map((p) => Number(p.includes("/") ? p.split("/")[1].slice(0, 4) : p.slice(0, 4)));
    const numeric = years.every((y, i) => Number.isFinite(y) && (i === 0 || y > years[i - 1]));
    const at = (i) => numeric ? (years[i] - years[0]) / (years.at(-1) - years[0]) : i / (periods.length - 1);
    const px = (i) => L + at(i) * (W - L - R), py = (v) => H - B - (high === low ? .5 : (v - low) / (high - low)) * (H - T - B);
    const current = slice(a.id, state.period).period;
    const lines = [...counties].sort((x, y) => Number(x.fips === state.county) - Number(y.fips === state.county)).map((c) => {
      let path = "", dashed = "", pen = false, last = null, before = "";
      periods.forEach((p, i) => {
        const v = all[p][c.fips];
        if (v == null) { pen = false; return; }
        const point = `${px(i).toFixed(1)} ${py(v).toFixed(1)}`;
        path += `${pen ? "L" : "M"}${point}`;
        // The step into a period the publisher has not finished counting is dashed.
        if (pen && a.preliminary?.includes(p)) dashed += `M${before}L${point}`;
        before = point;
        pen = true; last = { i, v };
      });
      if (!last) return "";
      const on = c.fips === state.county;
      const marks = on ? periods.map((p, i) => all[p][c.fips] == null ? "" : `<circle cx="${px(i)}" cy="${py(all[p][c.fips])}" r="3.5" data-tip="${esc(`${c.full}, ${periodText(a, p)}\n${format(all[p][c.fips], a)}`)}"/>`).join("") : "";
      return `<g data-county="${c.fips}" role="button" tabindex="0" aria-pressed="${on}" aria-label="${esc(c.full + " over time")}" data-tip="${esc(`${c.full}\n${periodText(a, periods[last.i])}: ${format(last.v, a)}`)}"${on ? ' class="on"' : ""}><path class="cx-hit" d="${path}"/><path d="${path}"/>${dashed ? `<path class="cx-prelim" d="${dashed}"/>` : ""}${marks}${on ? `<text x="${px(last.i) + 7}" y="${py(last.v) + 4}">${esc(short[c.name] ?? c.name)}</text>` : ""}</g>`;
    }).join("");
    const now = periods.indexOf(current);
    const ticks = [0, periods.length - 1].map((i) => `<text class="cx-tick" x="${px(i)}" y="${H - 10}" text-anchor="middle">${esc(edge(periods[i]))}${a.preliminary?.includes(periods[i]) ? "*" : ""}</text>`).join("");
    const toggle = trendChoices().length > 1 ? `<div class="cx-choices" role="group" aria-label="Measure to plot">${trendChoices().map(id => `<button type="button" data-trend="${esc(id)}" aria-pressed="${a.id === id}">${esc(measures.get(id).label)}</button>`).join("")}</div>` : "";
    return `${toggle}${trendSummary(a, periods, all)}<svg class="cx-time" viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(a.label + " over time, one line per county")}">
      <line class="cx-axis" x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}"/>
      <text class="cx-tick" x="${L - 6}" y="${py(high) + 4}" text-anchor="end">${esc(format(high, a))}</text><text class="cx-tick" x="${L - 6}" y="${py(low) + 4}" text-anchor="end">${esc(format(low, a))}</text>${ticks}
      ${now >= 0 ? `<line class="cx-now" x1="${px(now)}" y1="${T}" x2="${px(now)}" y2="${H - B}"/>` : ""}${lines}</svg>${a.preliminary?.length ? `<p class="cx-note">* ${esc(a.preliminary.map(periodName).join(", "))}: preliminary, dashed.</p>` : ""}`;
  }

  // What the current chart computes, and where each value came from.
  const calculations = {
    rank: "Counties ordered by the publisher's value for one period. Nothing is computed.",
    relate: "Each dot represents a county with both measures. A dashed line shows the least-squares fit when horizontal values vary. The pattern alone cannot establish cause and effect.",
    time: "Change is the last period's value minus the first's (percentage points for percentages). Percent change divides that by the first value.",
    profile: "Each row places the county among the nine on that measure's own range. Nothing is computed.",
    grid: "Each row is shaded on its own range, lightest for the lowest county. Nothing is computed.",
  };
  // Carry the actual period for each measure, including when the other map uses a different year.
  function sourceUrl(m) {
    if (m.id.startsWith("series:")) return comparisonUrl(m);
    if (!m.href.includes("?measure=")) return m.href;
    const url = new URL(m.href, location.origin);
    url.searchParams.set("geo_id", "county:" + state.county);
    const period = slice(m.id, state.period).period;
    if (period) url.searchParams.set("period", period);
    const other = m.other?.[period]?.[state.county];
    if (other) url.searchParams.set("other", other);
    url.searchParams.set("from_explorer", selection().toString());
    return url.pathname + url.search;
  }
  function traceUrl(m, fips) {
    if (!m.href.includes("?measure=")) return m.provenance;
    const { period, by } = slice(m.id, state.period);
    if (by[fips] == null) return m.provenance;
    return m.provenance + "&" + new URLSearchParams({ geo_id: "county:" + fips, period, other: m.other?.[period]?.[fips] ?? "" });
  }

  // Export the maps exactly as loaded. Keep the raw data and display multiplier separate.
  function downloadMaps() {
    const lines = [["county_fips", "county", "selected", "measure_id", "measure", "period", "source_years", "value", "unit", "low", "high",
      "range_type", "display_factor", "display_unit", "preliminary", "source", "calculation", "provenance", "explorer"]];
    for (const id of [state.a, state.b].filter(Boolean)) {
      const m = measures.get(id);
      const { period, by } = slice(id, state.period);
      for (const county of counties) {
        const fips = county.fips;
        const [lo, hi] = m.ranges?.[period]?.[fips] ?? [];
        lines.push([fips, county.full, fips === state.county, id, m.label, period, m.sourceYears, by[fips], m.unit, lo, hi,
          lo == null ? "none" : m.rangeKind, m.factor ?? 1, unit(m), !!m.preliminary?.includes(period), m.source, m.calculated,
          new URL(traceUrl(m, fips), location.origin).href, location.origin + location.pathname + "?" + selection()]);
      }
    }
    const cell = value => {
      const text = String(value ?? "");
      const safe = typeof value === "string" && /^\s*[=+@-]/.test(text) ? "'" + text : text;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const csv = lines.map(row => row.map(cell).join(",")).join("\r\n") + "\r\n";
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    link.download = "county-map-values.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  function figureSource(a, b, open) {
    const cite = (m) => `<a href="${esc(sourceUrl(m))}">${esc(sourceDate(m, slice(m.id, state.period).period))}</a>`;
    const trace = (m) => `<a href="${esc(traceUrl(m, state.county))}">${esc(m.label)}</a>`;
    const withheld = [a, b].filter((m) => m && m.rules?.trend && periodsOf(m.id).length > 1).map((m) => `${esc(m.label)}: ${esc(m.rules.trend)}`);
    const limit = state.chart === "relate" && associationLimit(a, b);
    return `<details class="figure-source"${open ? " open" : ""}><summary>Source and calculation</summary><dl><dt>Calculation</dt><dd>${esc(limit || calculations[state.chart])}</dd>`
      + (withheld.length ? `<dt>No trend</dt><dd>${withheld.join(" ")}</dd>` : "")
      + `<dt>Values</dt><dd>${cite(a)}${b ? " · " + cite(b) : ""}</dd>`
      + `<dt>Trace</dt><dd>${trace(a)}${b ? " · " + trace(b) : ""}</dd></dl></details>`;
  }

  const countyChips = () => `<div class="cx-counties" role="group" aria-label="County">${counties.map((c) => `<button type="button" data-county="${c.fips}" aria-pressed="${c.fips === state.county}">${esc(c.name)}</button>`).join("")}</div>`;

  function profile() {
    const name = countyName(state.county);
    const available = data.measures.filter((m) => slice(m.id, state.period).by[state.county] != null);
    const brief = representative(available).slice(0, 7);
    const rows = state.full ? data.measures : brief;
    const toggle = brief.length < data.measures.length
      ? `<button type="button" data-profile-all aria-expanded="${state.full}" aria-controls="cx-profile-list">${state.full ? "Show highlights" : `All ${data.measures.length} measures`}</button>` : "";
    return `<div class="cx-profile-head"><h2>How ${esc(countyFull(state.county))} compares</h2><button type="button" data-copy-url>Copy link</button></div>
      ${countyChips()}
      <div class="cx-profile-head"><p class="cx-key"><i class="cx-dot cx-dot-a" aria-hidden="true"></i>${esc(name)}<i class="cx-dot" aria-hidden="true"></i>Other counties</p>${toggle}</div>
      <ul class="cx-profile" id="cx-profile-list">${rows.map((m) => {
      const { by, period } = slice(m.id, state.period);
      const range = extent(by), own = by[state.county];
      const dots = counties.filter((c) => c.fips !== state.county && by[c.fips] != null).map((c) => `<i class="cx-dot" style="left:${place(by[c.fips], range)}%"></i>`).join("");
      return `<li><button type="button" data-a="${esc(m.id)}" aria-pressed="${m.id === state.a}"><span class="cx-profile-name">${esc(m.label)}<small>${esc(caption(m, period))}</small></span>
        <span class="cx-track">${dots}${own == null ? "" : `<i class="cx-dot cx-dot-a" style="left:${place(own, range)}%"></i>`}</span><b>${esc(format(own, m))}</b></button></li>`;
    }).join("")}</ul>
      <p class="cx-note"><a href="/discover/county/${encodeURIComponent(name.toLowerCase())}">Research in ${esc(countyFull(state.county))}</a></p>`;
  }

  function grid() {
    const rows = shown().map((m) => ({ m, ...slice(m.id, state.period) })).filter(({ by }) => Object.keys(by).length >= 3);
    if (!rows.length) return `<p class="cx-prompt">No measure matches.</p>`;
    return `<div class="cx-heat-wrap"><table class="cx-heat"><thead><tr><td></td>${counties.map((c) => `<th scope="col"><button type="button" data-county="${c.fips}" aria-pressed="${c.fips === state.county}">${esc(short[c.name] ?? c.name)}</button></th>`).join("")}</tr></thead>
      <tbody>${rows.map(({ m, period, by }) => {
        const date = years(m, period) || "Period not stated";
        const range = extent(by);
        return `<tr${m.id === state.a ? ' class="on"' : ""}><th scope="row"><button type="button" data-a="${esc(m.id)}">${esc(m.label)}<small>${esc(date)}</small></button></th>${counties.map((c) => {
          const detail = `${m.label}, ${date}, ${c.full}, ${format(by[c.fips], m, true)}`;
          return `<td${c.fips === state.county ? ' class="on"' : ""}><button type="button" class="cx-cell" data-tone="${tone(by[c.fips], range)}" data-a="${esc(m.id)}" data-county="${c.fips}" data-tip="${esc(detail)}" aria-label="${esc(detail)}"></button></td>`;
        }).join("")}</tr>`;
      }).join("")}</tbody></table></div><p class="cx-note">Each row has its own scale.</p>`;
  }

  function render() {
    if (unavailable) {
      part("question h1").textContent = "Selection unavailable";
      part("chart").innerHTML = `<p class="cx-prompt" role="status">The requested ${unavailable} is unavailable. <a href="/discover/data">Open the county explorer</a> or choose another question.</p>`;
      root.classList.add("cx-unavailable");
      return;
    }
    root.classList.remove("cx-unavailable");
    const a = measures.get(state.a);
    if (!a) { part("chart").innerHTML = `<p class="cx-prompt">No county measures are available.</p>`; return; }
    const b = state.b ? measures.get(state.b) : null;
    const list = shown();
    if (state.period != null && !supportsPeriod(state.period)) state.period = null;
    const series = timeline(), periods = periodsOf(series);
    const current = slice(series, state.period).period;
    if (state.chart === "time" && trendChoices().includes(series)) {
      state.trend = series;
      state.period = current;
    }
    remember();
    let question = "";
    for (const link of root.querySelectorAll(".cx-questions a")) {
      const asked = new URL(link.href).searchParams;
      const on = asked.get("a") === state.a && asked.get("b") === state.b && asked.get("chart") === state.chart
        && (!asked.has("county") || asked.get("county") === state.county)
        && (!asked.has("period") || asked.get("period") === current);
      if (on) {
        link.setAttribute("aria-current", "true");
        question = link.textContent;
      } else link.removeAttribute("aria-current");
    }

    const heading = state.chart === "time" && b ? "Trend for " + measures.get(series).label : question || (b ? "Compare county measures" : a.label);
    if (part("question h1").textContent !== heading) part("question h1").textContent = heading;
    const metadata = caption(a, current);
    part("picked").innerHTML = b ? "" : `<span class="sr-only">${esc(a.label)}</span> ${esc(metadata)}`;

    part("maps").className = "cx-maps" + (b ? " cx-two" : "");
    part("maps").innerHTML = shapes + map(a.id, "a") + (b ? map(b.id, "b") : "");

    for (const button of root.querySelectorAll("[data-chart]")) {
      const id = button.dataset.chart;
      button.setAttribute("aria-pressed", String(id === state.chart));
    }
    part("pairs").innerHTML = "";
    part("chart").innerHTML = { rank, relate, time, profile, grid }[state.chart]();

    const open = part("figure")?.querySelector("details")?.open;
    // The slider stays in the page while its periods are unchanged, so a drag is not cut short by a redraw.
    const footKey = [a.id, b?.id, state.chart === "time", series, periods.join(",")].join("|");
    const range = part("foot").querySelector(".cx-period input");
    if (footKey === drawnFoot && range) {
      range.value = String(Math.max(0, periods.indexOf(current)));
      range.setAttribute("aria-valuetext", periodText(measures.get(series), current) ?? "");
      part("foot").querySelector(".cx-period output").textContent = periodText(measures.get(series), current) ?? "";
    } else {
      drawnFoot = footKey;
      const slider = periods.length > 1 && (state.chart !== "time" || trendChoices().length)
        ? `<label class="cx-period"><span>${esc(edge(periods[0]))}</span><input type="range" min="0" max="${periods.length - 1}" step="1" value="${Math.max(0, periods.indexOf(current))}" aria-label="Period for ${esc(measures.get(series).label)}" aria-valuetext="${esc(periodText(measures.get(series), current) ?? "")}"><span>${esc(edge(periods.at(-1)))}</span><output>${esc(periodText(measures.get(series), current) ?? "")}</output></label>` : "";
      part("foot").innerHTML = `${slider}<div class="cx-figure"></div><div class="cx-links"></div><button type="button" class="cx-download">Download map values as CSV (${counties.length * (b ? 2 : 1)} rows)</button>`;
    }
    part("figure").innerHTML = figureSource(a, b, open);
    const paired = a.id.startsWith("series:") ? a : b?.id.startsWith("series:") ? b : null;
    part("links").innerHTML = paired ? `<a href="${esc(comparisonUrl(paired))}">Compare two counties</a>` : "";

    // County selection leaves the small maps alone. Period changes must refresh the colors and dates.
    const gridKey = [state.subject, state.find, state.a, state.b, state.period].join("|");
    if (gridKey === drawnGrid) return;
    drawnGrid = gridKey;
    // The find box is built once; rebuilding it on each keystroke would move the caret and break composition.
    const find = part("subjects").querySelector(".cx-find input");
    if (find) {
      for (const button of part("subjects").querySelectorAll("[data-subject]")) button.setAttribute("aria-pressed", String(!state.find && button.dataset.subject === state.subject));
      if (find.value !== state.find) find.value = state.find;
    } else {
      part("subjects").innerHTML = data.subjects.map((s) => `<button type="button" data-subject="${s.id}" aria-pressed="${!state.find && s.id === state.subject}">${esc(s.name)}</button>`).join("")
        + `<label class="cx-find"><span class="sr-only">Find a measure</span><input type="search" placeholder="Find a measure" value="${esc(state.find)}"></label>`;
    }

    part("grid").innerHTML = list.length ? list.map((m) => {
      const { by, period } = slice(m.id, state.period);
      const mark = m.id === state.a ? " cx-is-a" : m.id === state.b ? " cx-is-b" : "";
      return `<div class="cx-tile${mark}"><button type="button" class="cx-tile-main" data-a="${esc(m.id)}" aria-pressed="${m.id === state.a}">${miniMap(by)}<span>${esc(m.label)}</span>${years(m, period) ? `<small>${esc(years(m, period))}</small>` : ""}</button>
        <button type="button" class="cx-tile-add" data-b="${esc(m.id)}" aria-label="Compare ${esc(m.label)} with ${esc(a.label)}" title="Compare with ${esc(a.label)}"${m.id === state.a ? " hidden" : ""}>${m.id === state.b ? "×" : "+"}</button></div>`;
    }).join("") : `<p class="cx-prompt">No measure matches.</p>`;
  }
  let drawnGrid = null, drawnFoot = null;

  // Input ------------------------------------------------------------------------------------
  function act(target) {
    const hit = target.closest("[data-a],[data-b],[data-trend],[data-county],[data-chart],[data-subject],[data-clear],[data-swap],[data-profile-all]");
    if (!hit || !root.contains(hit)) return false;
    const d = hit.dataset;
    if (d.trend) {
      state.trend = d.trend;
      state.period = slice(d.trend, state.period).period;
    } else if ("swap" in d && state.b) [state.a, state.b] = [state.b, state.a];
    else if ("profileAll" in d) state.full = !state.full;
    else if (d.clear) state.b = null;
    else if (d.chart) state.chart = d.chart;
    else if (d.subject) { state.subject = d.subject; state.find = ""; }
    else if (d.b) {
      state.b = state.b === d.b ? null : d.b;
      if (state.b) state.chart = "relate";
    } else {
      if (d.a && d.a !== state.a) { if (d.a === state.b) state.b = null; state.a = d.a; }
      if (d.county) {
        if (d.county === state.right) state.right = state.county;
        state.county = d.county;
      }
    }
    render();
    return true;
  }
  const live = () => root.classList.contains("cx-live");
  root.addEventListener("click", (event) => {
    if (!live()) return;
    if (event.target.matches?.(".cx-download")) { downloadMaps(); return; }
    const start = event.target.closest(".cx-questions a");
    if (start) {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      state.right = null;
      state.find = "";
      select(new URL(start.href).searchParams);
      render();
      part("questions").open = false;
      part("questions").querySelector("summary")?.focus();
      return;
    }
    const keep = document.activeElement?.closest?.("[data-a],[data-b],[data-trend],[data-county],[data-chart],[data-subject],[data-profile-all],[data-clear],[data-swap]");
    const selector = keep && [...keep.attributes].filter((x) => x.name.startsWith("data-") && x.name !== "data-tip" && x.name !== "data-tone").map((x) => `[${x.name}="${CSS.escape(x.value)}"]`).join("");
    const zone = keep?.closest(".cx-chart,.cx-maps,.cx-grid,.cx-subjects,.cx-pairs,.cx-charts,.cx-picked")?.className.split(" ")[0];
    const tile = event.target.closest(".cx-tile");
    if (!act(event.target)) return;
    if (tile && part("starts").getBoundingClientRect().top < 0) {
      part("starts").scrollIntoView({ block: "start" });
      part("chart").focus({ preventScroll: true });
    } else if (selector && zone) {
      (root.querySelector(`.${zone} ${selector}`) ?? part("chart")).focus({ preventScroll: true });
    }
  });
  root.addEventListener("keydown", (event) => {
    if ((event.key === "Enter" || event.key === " ") && event.target.matches("g[role=button]")) { event.preventDefault(); event.target.dispatchEvent(new MouseEvent("click", { bubbles: true })); }
  });
  root.addEventListener("input", (event) => {
    if (!live()) return;
    if (event.target.matches(".cx-period input")) {
      state.period = periodsOf(timeline())[Number(event.target.value)] ?? null;
      render();
    } else if (event.target.matches(".cx-picker input")) {
      part("choices").innerHTML = choices(event.target.value);
    } else if (event.target.matches(".cx-find input")) {
      state.find = event.target.value;
      render();
    }
  });

  function start() {
    const retry = document.activeElement?.matches?.(".cx-retry");
    part("request").textContent = "Loading county estimates…";
    if (retry) part("fallback").querySelector("a")?.focus({ preventScroll: true });
    fetch(data.api + "/explorer", { credentials: "same-origin", signal: globalThis.AbortSignal?.timeout?.(12000) })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error(String(response.status))))
      .then((catalog) => {
        const focused = part("fallback")?.contains?.(document.activeElement);
        begin(catalog);
        root.classList.add("cx-live");
        render();
        if (focused) part("chart").focus({ preventScroll: true });
      })
      .catch(() => {
        root.classList.remove("cx-live");
        part("request").innerHTML = `The data did not load. <button type="button" class="cx-retry">Try again</button>`;
        root.querySelector(".cx-retry").addEventListener("click", start, { once: true });
      });
  }
  start();
})();
