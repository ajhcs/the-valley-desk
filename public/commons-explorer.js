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
    const at = period != null && all[period] ? period : bestPeriod(id);
    return { period: at, by: at == null ? {} : all[at] };
  }
  const extent = (by) => {
    const list = Object.values(by);
    return list.length ? [Math.min(...list), Math.max(...list)] : [0, 0];
  };
  const tone = (v, [low, high]) => v == null ? 0 : high === low ? 3 : 1 + Math.min(3, Math.floor(((v - low) / (high - low)) * 4));
  const place = (v, [low, high]) => high === low ? 50 : 4 + 92 * (v - low) / (high - low);

  function format(v, m) {
    if (v == null) return "–";
    const size = Math.abs(v);
    const digits = size >= 100 ? 0 : size >= 10 ? 1 : size >= 1 ? 2 : 3;
    const text = size >= 1e6 ? (v / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 }) + "M"
      : size >= 100 ? Math.round(v).toLocaleString("en-US")
      : size >= 1 ? v.toLocaleString("en-US", { maximumFractionDigits: digits })
      : v.toLocaleString("en-US", { maximumSignificantDigits: 3 });
    return (m?.money ? "$" : "") + text + (m?.unit === "%" ? "%" : "");
  }

  // Selection --------------------------------------------------------------------------------
  const url = new URLSearchParams(location.search);
  const state = { a: null, b: null, county: "42101", chart: "rank", subject: null, period: url.get("period"), find: "" };
  function begin(catalog) {
    data.measures = catalog.measures;
    data.subjects = catalog.subjects;
    for (const m of catalog.measures) { measures.set(m.id, m); values.set(m.id, m.periods); }
    const pick = (id) => id && measures.has(id) ? id : null;
    state.a = pick(url.get("a")) ?? catalog.measures.find((m) => /^Life Expectancy$/.test(m.label))?.id ?? catalog.measures[0]?.id ?? null;
    state.b = pick(url.get("b"));
    if (state.b === state.a) state.b = null;
    if (counties.some((c) => c.fips === url.get("county"))) state.county = url.get("county");
    state.chart = charts.includes(url.get("chart")) ? url.get("chart") : state.b ? "relate" : "rank";
    state.subject = catalog.subjects.some((s) => s.id === url.get("subject")) ? url.get("subject") : measures.get(state.a)?.subject ?? catalog.subjects[0]?.id;
  }

  function remember() {
    const next = new URLSearchParams({ view: "explore" });
    for (const key of ["a", "b", "county", "chart", "subject", "period"]) if (state[key]) next.set(key, state[key]);
    history.replaceState(null, "", location.pathname + "?" + next);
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

  function map(id, hue) {
    const m = measures.get(id);
    const { period, by } = slice(id, state.period);
    const range = extent(by);
    const order = [...counties].sort((x, y) => Number(x.fips === state.county) - Number(y.fips === state.county));
    const paths = order.map((c) => {
      const v = by[c.fips];
      const tip = `${c.name} County\n${format(v, m)}`;
      return `<g data-tone="${tone(v, range)}" data-county="${c.fips}" data-tip="${esc(tip)}" role="button" tabindex="0" aria-label="${esc(c.name + " County, " + format(v, m))}"${c.fips === state.county ? ' class="on" aria-pressed="true"' : ""}><use href="#cx-shape-${c.fips}"/></g>`;
    }).join("");
    const labels = counties.map((c) => {
      const v = by[c.fips];
      return `<text class="cx-map-label" data-shade="${tone(v, range)}" x="${c.x}" y="${c.y}"><tspan x="${c.x}" dy="-.2em">${esc(short[c.name] ?? c.name)}</tspan><tspan class="cx-map-value" x="${c.x}" dy="1.15em">${esc(format(v, m))}</tspan></text>`;
    }).join("");
    const key = Object.keys(by).length
      ? `<div class="cx-scale" aria-hidden="true"><span>${esc(format(range[0], m))}</span><i data-tone="1"></i><i data-tone="2"></i><i data-tone="3"></i><i data-tone="4"></i><span>${esc(format(range[1], m))}</span></div>`
      : `<p class="cx-wait">No county values</p>`;
    return `<figure class="cx-map cx-hue-${hue}"><svg viewBox="${data.viewBox}" role="group" aria-label="${esc(m.label + (period ? ", " + period : "") + ", by county")}"><g class="cx-map-shapes">${paths}</g><g aria-hidden="true">${labels}</g></svg>${key}</figure>`;
  }

  function miniMap(m) {
    const { by } = slice(m.id, null);
    const range = extent(by);
    return `<svg viewBox="${data.viewBox}" aria-hidden="true">${counties.map((c) => `<use href="#cx-shape-${c.fips}" data-tone="${tone(by[c.fips], range)}"/>`).join("")}</svg>`;
  }

  function rank() {
    const a = measures.get(state.a), b = state.b ? measures.get(state.b) : null;
    const left = slice(a.id, state.period), right = b ? slice(b.id, state.period) : null;
    const ra = extent(left.by), rb = right ? extent(right.by) : null;
    const rows = [...counties].sort((x, y) => (left.by[y.fips] ?? -Infinity) - (left.by[x.fips] ?? -Infinity));
    return `<ol class="cx-rank">${rows.map((c) => {
      const va = left.by[c.fips], vb = right?.by[c.fips];
      return `<li><button type="button" data-county="${c.fips}"${c.fips === state.county ? ' aria-pressed="true"' : ' aria-pressed="false"'}>
        <span class="cx-rank-name">${esc(c.name)}</span>
        <span class="cx-track">${va == null ? "" : `<i class="cx-dot cx-dot-a" style="left:${place(va, ra)}%"></i>`}${vb == null ? "" : `<i class="cx-dot cx-dot-b" style="left:${place(vb, rb)}%"></i>`}</span>
        <span class="cx-rank-value"><b>${esc(format(va, a))}</b>${b ? `<em>${esc(format(vb, b))}</em>` : ""}</span></button></li>`;
    }).join("")}</ol><p class="cx-note">Lowest at left, highest at right${b ? ", each measure on its own scale" : ""}.</p>`;
  }

  function relate() {
    if (!state.b) return `<p class="cx-prompt">Add a second measure with <b>+</b> on any map below.</p>`;
    const a = measures.get(state.a), b = measures.get(state.b);
    const ya = slice(a.id, state.period).by, xb = slice(b.id, state.period).by;
    const points = counties.filter((c) => ya[c.fips] != null && xb[c.fips] != null).map((c) => ({ c, x: xb[c.fips], y: ya[c.fips] }));
    if (points.length < 3) return `<p class="cx-prompt">These two measures share too few counties to plot.</p>`;
    const W = 440, H = 330, L = 52, R = 16, T = 26, B = 44;
    const rx = extent(Object.fromEntries(points.map((p) => [p.c.fips, p.x]))), ry = extent(Object.fromEntries(points.map((p) => [p.c.fips, p.y])));
    const px = (v) => L + (rx[1] === rx[0] ? .5 : (v - rx[0]) / (rx[1] - rx[0])) * (W - L - R - 20) + 10;
    const py = (v) => H - B - (ry[1] === ry[0] ? .5 : (v - ry[0]) / (ry[1] - ry[0])) * (H - T - B - 20) - 10;
    // Least-squares line across the counties plotted.
    const n = points.length, mx = points.reduce((s, p) => s + p.x, 0) / n, my = points.reduce((s, p) => s + p.y, 0) / n;
    const sxx = points.reduce((s, p) => s + (p.x - mx) ** 2, 0), sxy = points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0);
    const fit = sxx ? (x) => my + (sxy / sxx) * (x - mx) : null;
    const clampY = (y) => Math.max(T, Math.min(H - B, y));
    const line = fit ? `<line class="cx-fit" x1="${px(rx[0])}" y1="${clampY(py(fit(rx[0])))}" x2="${px(rx[1])}" y2="${clampY(py(fit(rx[1])))}"/>` : "";
    // A name is drawn only where it clears every dot and the names already placed; the selected county goes first.
    const boxes = points.map((p) => ({ x0: px(p.x) - 8, x1: px(p.x) + 8, y0: py(p.y) - 8, y1: py(p.y) + 8, of: p.c.fips }));
    const named = new Map();
    for (const p of [...points].sort((p, q) => Number(q.c.fips === state.county) - Number(p.c.fips === state.county))) {
      const x = px(p.x), y = py(p.y), width = (short[p.c.name] ?? p.c.name).length * 6.6 + 6;
      for (const flip of x > W - 110 ? [true, false] : [false, true]) {
        const box = { x0: flip ? x - 13 - width : x + 11, x1: flip ? x - 11 : x + 13 + width, y0: y - 8, y1: y + 8, of: p.c.fips };
        const clear = box.x0 > L && box.x1 < W && boxes.every((other) => other.of === box.of || box.x1 < other.x0 || box.x0 > other.x1 || box.y1 < other.y0 || box.y0 > other.y1);
        if (clear || p.c.fips === state.county) { named.set(p.c.fips, flip); boxes.push(box); break; }
      }
    }
    const dots = [...points].sort((p, q) => Number(p.c.fips === state.county) - Number(q.c.fips === state.county)).map((p) => {
      const on = p.c.fips === state.county, x = px(p.x), y = py(p.y), flip = named.get(p.c.fips);
      return `<g data-county="${p.c.fips}" role="button" tabindex="0" aria-pressed="${on}" aria-label="${esc(`${p.c.name} County: ${a.label} ${format(p.y, a)}, ${b.label} ${format(p.x, b)}`)}" data-tip="${esc(`${p.c.name} County\n${a.label}: ${format(p.y, a)}\n${b.label}: ${format(p.x, b)}`)}"${on ? ' class="on"' : ""}>
        <circle cx="${x}" cy="${y}" r="${on ? 9 : 6.5}"/>${named.has(p.c.fips) ? `<text x="${x + (flip ? -13 : 13)}" y="${y + 4}" text-anchor="${flip ? "end" : "start"}">${esc(short[p.c.name] ?? p.c.name)}</text>` : ""}</g>`;
    }).join("");
    const clip = (text) => text.length > 46 ? text.slice(0, 45) + "…" : text;
    return `<svg class="cx-scatter" viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(a.label + " against " + b.label + ", one dot per county")}">
      <line class="cx-axis" x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}"/><line class="cx-axis" x1="${L}" y1="${T}" x2="${L}" y2="${H - B}"/>
      <text class="cx-axis-a" x="${L - 6}" y="14">↑ ${esc(clip(a.label))}</text><text class="cx-axis-b" x="${W - R}" y="${H - 8}" text-anchor="end">${esc(clip(b.label))} →</text>
      <text class="cx-tick" x="${L - 6}" y="${py(ry[1]) + 4}" text-anchor="end">${esc(format(ry[1], a))}</text><text class="cx-tick" x="${L - 6}" y="${py(ry[0]) + 4}" text-anchor="end">${esc(format(ry[0], a))}</text>
      <text class="cx-tick" x="${px(rx[0])}" y="${H - B + 16}" text-anchor="middle">${esc(format(rx[0], b))}</text><text class="cx-tick" x="${px(rx[1])}" y="${H - B + 16}" text-anchor="middle">${esc(format(rx[1], b))}</text>
      ${line}${dots}</svg><p class="cx-note">One dot per county; point at a dot for its name. The line is the straight-line fit across them.</p>`;
  }

  function time() {
    const a = measures.get(state.a);
    const periods = periodsOf(a.id);
    if (periods.length < 2) return `<p class="cx-prompt">The publisher gives this measure for one period.</p>`;
    const all = values.get(a.id);
    const W = 440, H = 320, L = 50, R = 64, T = 14, B = 30;
    const every = periods.flatMap((p) => Object.values(all[p]));
    const low = Math.min(...every), high = Math.max(...every);
    const years = periods.map((p) => Number(p.slice(0, 4)));
    const numeric = years.every((y, i) => Number.isFinite(y) && (i === 0 || y > years[i - 1]));
    const at = (i) => numeric ? (years[i] - years[0]) / (years.at(-1) - years[0]) : i / (periods.length - 1);
    const px = (i) => L + at(i) * (W - L - R), py = (v) => H - B - (high === low ? .5 : (v - low) / (high - low)) * (H - T - B);
    const current = slice(a.id, state.period).period;
    const lines = [...counties].sort((x, y) => Number(x.fips === state.county) - Number(y.fips === state.county)).map((c) => {
      let path = "", pen = false, last = null;
      periods.forEach((p, i) => {
        const v = all[p][c.fips];
        if (v == null) { pen = false; return; }
        path += `${pen ? "L" : "M"}${px(i).toFixed(1)} ${py(v).toFixed(1)}`;
        pen = true; last = { i, v };
      });
      if (!last) return "";
      const on = c.fips === state.county;
      const marks = on ? periods.map((p, i) => all[p][c.fips] == null ? "" : `<circle cx="${px(i)}" cy="${py(all[p][c.fips])}" r="3.5" data-tip="${esc(`${c.name} County, ${p}\n${format(all[p][c.fips], a)}`)}"/>`).join("") : "";
      return `<g data-county="${c.fips}" role="button" tabindex="0" aria-pressed="${on}" aria-label="${esc(c.name + " County over time")}" data-tip="${esc(`${c.name} County\n${periods[last.i]}: ${format(last.v, a)}`)}"${on ? ' class="on"' : ""}><path class="cx-hit" d="${path}"/><path d="${path}"/>${marks}${on ? `<text x="${px(last.i) + 7}" y="${py(last.v) + 4}">${esc(short[c.name] ?? c.name)}</text>` : ""}</g>`;
    }).join("");
    const now = periods.indexOf(current);
    const ticks = [0, periods.length - 1].map((i) => `<text class="cx-tick" x="${px(i)}" y="${H - 10}" text-anchor="middle">${esc(periods[i].slice(0, 10))}</text>`).join("");
    return `<svg class="cx-time" viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(a.label + " over time, one line per county")}">
      <line class="cx-axis" x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}"/>
      <text class="cx-tick" x="${L - 6}" y="${py(high) + 4}" text-anchor="end">${esc(format(high, a))}</text><text class="cx-tick" x="${L - 6}" y="${py(low) + 4}" text-anchor="end">${esc(format(low, a))}</text>${ticks}
      ${now >= 0 ? `<line class="cx-now" x1="${px(now)}" y1="${T}" x2="${px(now)}" y2="${H - B}"/>` : ""}${lines}</svg>`;
  }

  const countyChips = () => `<div class="cx-counties" role="group" aria-label="County">${counties.map((c) => `<button type="button" data-county="${c.fips}" aria-pressed="${c.fips === state.county}">${esc(c.name)}</button>`).join("")}</div>`;

  function profile() {
    const rows = shown().filter((m) => Object.keys(slice(m.id, null).by).length >= 3);
    if (!rows.length) return `<p class="cx-prompt">No measure matches.</p>`;
    return `${countyChips()}<ul class="cx-profile">${rows.map((m) => {
      const { by } = slice(m.id, null);
      const range = extent(by), own = by[state.county];
      const dots = counties.filter((c) => c.fips !== state.county && by[c.fips] != null).map((c) => `<i class="cx-dot" style="left:${place(by[c.fips], range)}%"></i>`).join("");
      return `<li><button type="button" data-a="${esc(m.id)}" aria-pressed="${m.id === state.a}"><span class="cx-profile-name">${esc(m.label)}</span>
        <span class="cx-track">${dots}${own == null ? "" : `<i class="cx-dot cx-dot-a" style="left:${place(own, range)}%"></i>`}</span><b>${esc(format(own, m))}</b></button></li>`;
    }).join("")}</ul><p class="cx-note">${esc(countyName(state.county))} among the nine counties. Lowest at left, highest at right.</p>`;
  }

  function grid() {
    const rows = shown().filter((m) => Object.keys(slice(m.id, null).by).length >= 3);
    if (!rows.length) return `<p class="cx-prompt">No measure matches.</p>`;
    return `<div class="cx-heat-wrap"><table class="cx-heat"><thead><tr><td></td>${counties.map((c) => `<th scope="col"><button type="button" data-county="${c.fips}" aria-pressed="${c.fips === state.county}">${esc(short[c.name] ?? c.name)}</button></th>`).join("")}</tr></thead>
      <tbody>${rows.map((m) => {
        const { by } = slice(m.id, null);
        const range = extent(by);
        return `<tr${m.id === state.a ? ' class="on"' : ""}><th scope="row"><button type="button" data-a="${esc(m.id)}">${esc(m.label)}</button></th>${counties.map((c) => `<td${c.fips === state.county ? ' class="on"' : ""}><button type="button" class="cx-cell" data-tone="${tone(by[c.fips], range)}" data-a="${esc(m.id)}" data-county="${c.fips}" data-tip="${esc(`${c.name} County\n${m.label}: ${format(by[c.fips], m)}`)}" aria-label="${esc(`${m.label}, ${c.name} County, ${format(by[c.fips], m)}`)}"></button></td>`).join("")}</tr>`;
      }).join("")}</tbody></table></div><p class="cx-note">Each row is shaded on its own scale, lightest for the lowest county.</p>`;
  }

  function render() {
    const a = measures.get(state.a);
    if (!a) { part("chart").innerHTML = `<p class="cx-prompt">No county measures are available.</p>`; return; }
    const b = state.b ? measures.get(state.b) : null;
    const list = shown();
    const periods = periodsOf(a.id);
    if (state.period != null && !periods.includes(state.period)) state.period = null;
    const current = slice(a.id, state.period).period;
    remember();

    const chip = (m, hue, period) => `<span class="cx-pick cx-pick-${hue}"><i aria-hidden="true"></i><span><b>${esc(m.label)}</b><small>${esc([m.source, period].filter(Boolean).join(" · "))}</small></span>${hue === "b" ? `<button type="button" data-clear="b" aria-label="Remove ${esc(m.label)}">×</button>` : ""}</span>`;
    part("picked").innerHTML = chip(a, "a", current) + (b
      ? `<button type="button" class="cx-swap" data-swap aria-label="Swap the two measures" title="Swap">⇄</button>${chip(b, "b", slice(b.id, state.period).period)}`
      : "");

    part("maps").className = "cx-maps" + (b ? " cx-two" : "");
    part("maps").innerHTML = shapes + map(a.id, "a") + (b ? map(b.id, "b") : "");

    for (const button of root.querySelectorAll("[data-chart]")) {
      const id = button.dataset.chart;
      button.setAttribute("aria-pressed", String(id === state.chart));
      button.classList.toggle("cx-dim", (id === "relate" && !b) || (id === "time" && periods.length < 2));
    }
    part("chart").innerHTML = { rank, relate, time, profile, grid }[state.chart]();

    // The slider stays in the page while its periods are unchanged, so a drag is not cut short by a redraw.
    const footKey = [a.id, b?.id, periods.join(",")].join("|");
    const range = part("foot").querySelector(".cx-period input");
    if (footKey === drawnFoot && range) {
      range.value = String(Math.max(0, periods.indexOf(current)));
      range.setAttribute("aria-valuetext", current ?? "");
      part("foot").querySelector(".cx-period output").textContent = current ?? "";
    } else {
      drawnFoot = footKey;
      const slider = periods.length > 1
        ? `<label class="cx-period"><span>${esc(periods[0].slice(0, 10))}</span><input type="range" min="0" max="${periods.length - 1}" step="1" value="${Math.max(0, periods.indexOf(current))}" aria-label="Period" aria-valuetext="${esc(current ?? "")}"><span>${esc(periods.at(-1).slice(0, 10))}</span><output>${esc(current ?? "")}</output></label>` : "";
      const cite = (m) => `<a href="${esc(m.href)}">${esc(m.source)}: values and source</a>`;
      part("foot").innerHTML = `${slider}<p class="cx-sources">${cite(a)}${b ? " · " + cite(b) : ""}</p>`;
    }

    // The small maps depend only on the list and the two picks, so a county or period change leaves them alone.
    const gridKey = [state.subject, state.find, state.a, state.b].join("|");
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
      const mark = m.id === state.a ? " cx-is-a" : m.id === state.b ? " cx-is-b" : "";
      return `<div class="cx-tile${mark}"><button type="button" class="cx-tile-main" data-a="${esc(m.id)}" aria-pressed="${m.id === state.a}">${miniMap(m)}<span>${esc(m.label)}</span></button>
        <button type="button" class="cx-tile-add" data-b="${esc(m.id)}" aria-label="Compare ${esc(m.label)} with ${esc(a.label)}" title="Compare with ${esc(a.label)}"${m.id === state.a ? " hidden" : ""}>${m.id === state.b ? "×" : "+"}</button></div>`;
    }).join("") : `<p class="cx-prompt">No measure matches.</p>`;
  }
  let drawnGrid = null, drawnFoot = null;

  // Input ------------------------------------------------------------------------------------
  function act(target) {
    const hit = target.closest("[data-a],[data-b],[data-county],[data-chart],[data-subject],[data-clear],[data-swap]");
    if (!hit || !root.contains(hit)) return false;
    const d = hit.dataset;
    if ("swap" in d && state.b) { [state.a, state.b] = [state.b, state.a]; state.period = null; }
    else if (d.clear) state.b = null;
    else if (d.chart) state.chart = d.chart;
    else if (d.subject) { state.subject = d.subject; state.find = ""; }
    else if (d.b) {
      state.b = state.b === d.b ? null : d.b;
      if (state.b) state.chart = "relate";
    } else {
      if (d.a && d.a !== state.a) { if (d.a === state.b) state.b = null; state.a = d.a; state.period = null; }
      if (d.county) state.county = d.county;
    }
    render();
    return true;
  }
  const live = () => root.classList.contains("cx-live");
  root.addEventListener("click", (event) => {
    if (!live()) return;
    const keep = document.activeElement?.closest?.("[data-a],[data-b],[data-county],[data-chart],[data-subject]");
    const selector = keep && [...keep.attributes].filter((x) => x.name.startsWith("data-") && x.name !== "data-tip" && x.name !== "data-tone").map((x) => `[${x.name}="${CSS.escape(x.value)}"]`).join("");
    const zone = keep?.closest(".cx-chart,.cx-maps,.cx-grid,.cx-subjects,.cx-charts")?.className.split(" ")[0];
    if (act(event.target) && selector && zone) root.querySelector(`.${zone} ${selector}`)?.focus({ preventScroll: true });
  });
  root.addEventListener("keydown", (event) => {
    if ((event.key === "Enter" || event.key === " ") && event.target.matches("g[role=button]")) { event.preventDefault(); event.target.dispatchEvent(new MouseEvent("click", { bubbles: true })); }
  });
  root.addEventListener("input", (event) => {
    if (!live()) return;
    if (event.target.matches(".cx-period input")) {
      state.period = periodsOf(state.a)[Number(event.target.value)] ?? null;
      render();
    } else if (event.target.matches(".cx-find input")) {
      state.find = event.target.value;
      render();
    }
  });

  function start() {
    part("chart").innerHTML = `<p class="cx-prompt">Loading</p>`;
    fetch(data.api + "/explorer", { credentials: "same-origin" })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error(String(response.status))))
      .then((catalog) => { begin(catalog); root.classList.add("cx-live"); render(); })
      .catch(() => {
        part("chart").innerHTML = `<p class="cx-prompt">The data did not load. <button type="button" class="cx-retry">Try again</button></p>`;
        root.querySelector(".cx-retry").addEventListener("click", start, { once: true });
      });
  }
  start();
})();
