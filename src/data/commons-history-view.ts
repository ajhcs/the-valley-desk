import { externalLink, html } from "../ingest/public-directory-ui";
import { pubPath, studyPath } from "../ingest/public-directory-research";
import type { CommonsDb } from "./commons";
import {
  asOfStates, categoryLabels, eventPage, historyEvent, historyEvents, historyFilters, historyRoute, researchLabels,
  roleLabels, serviceLabels, sitePage, stageLabels, type HistoryEvent, type HistoryFilters, type HistoryPlan, type HistorySite, type HistoryStage,
} from "./commons-history";
import { countyNames } from "./commons-query";

// Pages for reviewed institutional history: the regional and filtered timeline, one event, and the
// section a hospital site profile shows.

const base = "/discover/data";
const api = "/api/data/v1" + historyRoute;
const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const precisionLabels = { day: "Exact day", month: "Month only", year: "Year only" } as const;
/** How a stage is dated: an exact day, one day in a range, a month or year, or an ongoing interval. */
function dateLabel(s: HistoryStage) {
  if (s.date_kind === "interval") return "Ongoing over these days";
  if (s.precision === "day" && s.date_low !== s.date_high) return "One day in this range";
  return precisionLabels[s.precision];
}
const statusLabels = { confirmed: "Confirmed", reported: "Reported", disputed: "Disputed" } as const;

function when(value: string | null, precision: HistoryStage["precision"] = "day", short = false) {
  if (!value) return "Undated";
  const [y, m, d] = value.split("-");
  const month = m ? months[Number(m) - 1]! : "";
  const name = short ? month.slice(0, 3) : month;
  if (precision === "year" || !m) return y!;
  if (precision === "month" || !d) return `${name} ${y}`;
  return `${name} ${Number(d)}, ${y}`;
}
// A month- or year-precision range inside one period reads as that period ("August 2025", not "August 2025 – August 2025").
function stageDate(s: HistoryStage | HistoryPlan, short = false) {
  const start = when(s.date_start, s.precision, short), end = s.date_end ? when(s.date_end, s.precision, short) : start;
  return end === start ? start : `${start} – ${end}`;
}
function span(e: HistoryEvent) {
  if (!e.date_low) return "Undated";
  return e.date_high && e.date_high !== e.date_low ? `${when(e.date_low, "day", true)} – ${when(e.date_high, "day", true)}` : when(e.date_low, "day", true);
}

const link = (href: string, label: string) => `<a href="${html(href)}">${html(label)}</a>`;
function url(fields: Record<string, string | number | undefined>, path = base) {
  const p = path === base ? new URLSearchParams({ view: "history" }) : new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== "") p.set(k, String(v));
  return path + (p.size ? "?" + p : "");
}
const filterFields = (f: HistoryFilters) => ({ site: f.site, county: f.county, service: f.service, category: f.category, stage: f.stage,
  research: f.research, as_of: f.as_of, date_from: f.date_from, date_to: f.date_to });

function siteLink(site: HistorySite) {
  if (site.site_id && site.roster_match) return link(sitePage(site.site_id), site.name);
  return `${html(site.name)} <small>not on the current site roster</small>`;
}
const original = (e: HistoryEvent) => e.sites.filter((s) => s.role === "affected" || s.role === "predecessor");
const receiving = (e: HistoryEvent) => e.sites.filter((s) => s.role === "receiving" || s.role === "successor");

function researchLink(ref: string, label: string) {
  if (/^https:\/\//.test(ref)) return externalLink(ref, label);
  if (ref.startsWith("/discover/")) return link(ref, label);
  if (/^NCT\d{8}$/.test(ref)) return link(studyPath(ref), label);
  if (ref.startsWith("publication:")) return link(pubPath(ref.slice("publication:".length)), label);
  return html(label);
}

function steps(shown: HistoryStage[]) {
  return `<ul class="history-steps">${shown.map((s) =>
    `<li><span>${html(stageLabels[s.stage])}${s.service !== "all" ? " · " + html(serviceLabels[s.service]) : ""}</span> <time${s.date_low ? ` datetime="${html(s.date_low)}"` : ""}>${html(stageDate(s, true))}</time>${s.as_of_state ? " · " + html(asOfStates[s.as_of_state]) : ""}</li>`).join("")}</ul>`;
}

function eventRow(e: HistoryEvent, site?: string) {
  const from = original(e), to = receiving(e);
  const role = site ? e.sites.find((s) => s.site_id === site) : undefined;
  const sites = [from.length ? from.map(siteLink).join(", ") : "", to.length ? "→ " + to.map(siteLink).join(", ") : ""].filter(Boolean).join(" ");
  const shown = site ? e.stages.filter((s) => !s.site_id || s.site_id === site) : e.stages;
  const siteLabel = from.length + to.length === 1 ? "Site" : "Sites";
  const summary = [sites ? siteLabel : "", shown.length ? `${shown.length} ${shown.length === 1 ? "stage" : "stages"}` : ""].filter(Boolean).join(" and ");
  return `<li><span class="history-when">${html(span(e))}</span><div>
    <a class="history-change" href="${html(eventPage(e.event_id, e.as_of))}">${html(e.title)}</a>
    <div class="history-meta">${html(categoryLabels[e.category])}${role ? " · " + html(roleLabels[role.role]) : ""} · ${e.county_fips.map((c) => link(url({ county: c }), countyNames[c] + " County")).join(", ")}
      ${summary ? `<details class="history-details"${e.as_of ? " open" : ""}><summary>${summary}</summary>
        ${sites ? `<p>${sites}</p>` : ""}${shown.length ? steps(shown) : ""}</details>` : ""}
    </div></div></li>`;
}

const selectOptions = (labels: Record<string, string>, current: string | undefined, all: string) =>
  `<option value="">${html(all)}</option>` + Object.entries(labels).map(([v, l]) => `<option value="${html(v)}"${v === current ? " selected" : ""}>${html(l)}</option>`).join("");

async function rosterName(db: CommonsDb, site: string) {
  try {
    const { results } = await db.prepare("SELECT name FROM hospital_coverage_sites WHERE id=?").bind(site).all<{ name: string }>();
    return results[0]?.name;
  } catch {
    return undefined;
  }
}

async function listView(db: CommonsDb, params: URLSearchParams, origin: string) {
  const f = historyFilters(params);
  const result = await historyEvents(db, f, origin);
  const siteName = f.site ? result.events.flatMap((e) => e.sites).find((s) => s.site_id === f.site)?.name ?? await rosterName(db, f.site) ?? f.site : "";
  const scope = [siteName, f.county ? countyNames[f.county] + " County" : "", f.research ? "Linked to " + f.research : "",
    f.service ? serviceLabels[f.service] : "", f.category ? categoryLabels[f.category] : "", f.stage ? stageLabels[f.stage] : "",
    f.date_from || f.date_to ? [f.date_from ? when(f.date_from) : "", f.date_to ? when(f.date_to) : ""].join(" – ") : "",
    f.as_of ? "As of " + when(f.as_of) : ""].filter(Boolean);
  const filters = filterFields(f);
  const filtered = Object.values(filters).some(Boolean);
  const fields = { ...filters, size: params.get("size") ? String(f.size) : undefined };
  const hidden = (["site", "research", "stage", "date_from", "date_to", "size"] as const).map((k) => fields[k] ? `<input type="hidden" name="${k}" value="${html(fields[k]!)}">` : "").join("");
  const form = `<form class="rr-form history-form" action="${base}" method="get"><input type="hidden" name="view" value="history">${hidden}
    <label>County<select name="county">${selectOptions(countyNames, f.county, "All counties")}</select></label>
    <label>Service<select name="service">${selectOptions(serviceLabels, f.service, "Any service")}</select></label>
    <label>Change<select name="category">${selectOptions(categoryLabels, f.category, "All changes")}</select></label>
    <label>As of<input type="date" name="as_of" value="${html(f.as_of ?? "")}"></label>
    <button class="button primary" type="submit">Apply</button></form>`;
  const pages = [f.page > 1 ? link(url({ ...fields, page: f.page > 2 ? f.page - 1 : undefined }), "← Newer") : "", result.next_page ? link(url({ ...fields, page: result.next_page }), "Older →") : ""].filter(Boolean).join("");
  const pastEnd = f.page > 1 && !result.events.length && result.total > 0;
  const body = result.events.length
    ? `<ol class="history-events">${result.events.map((e) => eventRow(e, f.site)).join("")}</ol>${pages ? `<nav class="rr-paging" aria-label="History pages">${pages}</nav>` : ""}`
    : pastEnd ? `<p class="history-empty">No events on this page. ${link(url(fields), "First page")}</p>`
    : `<p class="history-empty">No reviewed history events have been published${filtered ? " for this selection" : " yet"}.${filtered ? " " + link(url({}), "Clear filters") : ""}</p>`;
  const exportQuery = { ...fields, page: f.page > 1 ? f.page : undefined };
  return { status: 200, title: "Institutional history", content: `<div class="rr-view history-view">
    <h1>Institutional history</h1>
    ${scope.length ? `<p class="rr-meta">${html(scope.join(" · "))}${f.site ? " · " + link(sitePage(f.site), "Site profile") : ""}${filtered ? " · " + link(url({}), "Clear filters") : ""}</p>` : ""}
    ${form}
    <div class="rr-heading"><p class="history-count"><strong>${result.total.toLocaleString("en-US")}</strong> ${result.total === 1 ? "event" : "events"}${result.events.length ? ` · reviewed ${html(when(result.events.map((e) => e.reviewed.date).sort().at(-1)!))}` : ""}</p>
      ${pastEnd ? "" : `<span>${link(url({ ...exportQuery, format: "csv" }, api), "CSV")} · ${link(url(exportQuery, api), "JSON")}</span>`}</div>
    ${body}</div>` };
}

/** Stages on a shared time axis, one lane per service. The stage list below carries the same values. */
function chart(e: HistoryEvent) {
  const dated = e.stages.filter((s) => s.date_low && s.date_high);
  if (dated.length < 2) return "";
  const t = (d: string) => Date.parse(d + "T00:00:00Z"), dayMs = 86_400_000;
  const points = dated.flatMap((s) => [t(s.date_low!), t(s.date_high!) + dayMs]);
  if (e.as_of) points.push(t(e.as_of));
  const lo = Math.min(...points), hi = Math.max(...points), range = Math.max(hi - lo, 30 * dayMs), pad = range * 0.04;
  const lanes = Object.keys(serviceLabels).filter((k) => dated.some((s) => s.service === k)) as HistoryStage["service"][];
  const width = 720, left = 128, right = 18, lane = 30, top = 6, height = top + lanes.length * lane + 30;
  const x = (ms: number) => left + ((ms - lo + pad) / (range + 2 * pad)) * (width - left - right);
  const ticks: string[] = [];
  const first = new Date(lo), last = new Date(hi);
  const monthly = range < 3 * 365 * dayMs;
  const step = monthly ? Math.max(1, Math.ceil(range / (30 * dayMs) / 8)) : Math.max(1, Math.ceil(range / (365 * dayMs) / 8));
  for (let d = monthly ? Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1) : Date.UTC(first.getUTCFullYear() + 1, 0, 1); d <= last.getTime();) {
    const at = new Date(d);
    const label = monthly ? (at.getUTCMonth() === 0 || !ticks.length ? `${months[at.getUTCMonth()]!.slice(0, 3)} ${at.getUTCFullYear()}` : months[at.getUTCMonth()]!.slice(0, 3)) : String(at.getUTCFullYear());
    ticks.push(`<line x1="${x(d).toFixed(1)}" x2="${x(d).toFixed(1)}" y1="${top}" y2="${height - 24}" class="history-grid"/><text x="${x(d).toFixed(1)}" y="${height - 8}" text-anchor="middle">${label}</text>`);
    d = monthly ? Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + step, 1) : Date.UTC(at.getUTCFullYear() + step, 0, 1);
  }
  const rows = lanes.map((service, i) => {
    const y = top + i * lane + lane / 2;
    const marks = dated.filter((s) => s.service === service).map((s) => {
      const n = e.stages.indexOf(s) + 1, a = x(t(s.date_low!)), b = x(t(s.date_high!) + dayMs);
      const state = s.as_of_state ? ` data-state="${s.as_of_state}"` : "";
      const title = `<title>${html(`${n}. ${stageLabels[s.stage]} · ${serviceLabels[s.service]} · ${stageDate(s)}`)}</title>`;
      return s.date_low === s.date_high || b - a < 7 ? `<circle cx="${a.toFixed(1)}" cy="${y}" r="5"${state}>${title}</circle>`
        : `<rect x="${a.toFixed(1)}" y="${y - 5}" width="${(b - a).toFixed(1)}" height="10"${state}>${title}</rect>`;
    }).join("");
    return `<line x1="${left}" x2="${width - right}" y1="${y}" y2="${y}" class="history-lane"/><text x="0" y="${y + 4}">${html(serviceLabels[service])}</text>${marks}`;
  }).join("");
  const asOf = e.as_of ? `<line x1="${x(t(e.as_of)).toFixed(1)}" x2="${x(t(e.as_of)).toFixed(1)}" y1="0" y2="${height - 24}" class="history-asof-line"/>` : "";
  return `<figure class="history-chart"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${html(`${dated.length} dated stages from ${when(dated.map((s) => s.date_low!).sort()[0]!)} to ${when(dated.map((s) => s.date_high!).sort().at(-1)!)}, by service. The stage list follows.`)}">${ticks.join("")}${rows}${asOf}</svg></figure>`;
}

async function eventView(db: CommonsDb, id: string, params: URLSearchParams, origin: string) {
  const asOf = historyFilters(new URLSearchParams(params.get("as_of") ? { as_of: params.get("as_of")! } : {})).as_of;
  const e = await historyEvent(db, id, origin, asOf);
  if (!e) return { status: 404, title: "History event not found", content: `<h1>History event not found</h1><p>${link(url({}), "Institutional history")}</p>` };
  const number = new Map(e.sources.map((s, i) => [s.source_id, i + 1]));
  const refs = (ids: string[]) => ids.map((id) => `<a href="#source-${html(id)}">${number.get(id)}</a>`).join(", ");
  const siteName = new Map(e.sites.filter((s) => s.site_id).map((s) => [s.site_id!, s]));
  const counties = e.county_fips.map((c) => `${link(url({ county: c }), countyNames[c] + " County")} <small>${link(`${base}?view=hospital-coverage&county=${c}`, "hospitals")}</small>`).join(", ");
  const sites = (list: HistorySite[], none: string) => list.length ? list.map((s) => siteLink(s) + (s.site_id ? ` <small>${link(url({ site: s.site_id }), "history")}</small>` : "")).join("<br>") : `<span class="history-none">${none}</span>`;
  const context = e.sites.filter((s) => s.role === "context");
  const stages = e.stages.map((s, i) => {
    const site = s.site_id ? siteName.get(s.site_id) : undefined;
    const state = s.as_of_state ? `<span class="history-state">${html(asOfStates[s.as_of_state])} on ${html(when(e.as_of!))}</span>` : "";
    // On an as_of view the full record stays visible; anything not public by then is marked as later information.
    const later = e.as_of && !s.as_of_public ? ` <small class="history-later">Later information</small>` : "";
    const plan = s.planned ? `<p class="history-meta">Planned for ${html(stageDate(s.planned))}${s.planned.note ? " (" + html(s.planned.note) + ")" : ""} · ${s.planned.knowable_from ? "Plan public from " + html(when(s.planned.knowable_from)) : "Plan's public date not established"} · Sources ${refs(s.planned.source_ids)}</p>` : "";
    return `<li id="stage-${i + 1}"${s.as_of_state ? ` data-state="${s.as_of_state}"` : ""}>
      <div class="history-when"><time datetime="${html(s.date_low ?? "")}">${html(stageDate(s))}</time><small>${dateLabel(s)}</small></div>
      <div><strong>${html(stageLabels[s.stage])}</strong> · ${html(serviceLabels[s.service])}${site ? " · " + siteLink(site) : ""}${later}
        ${s.note ? `<p>${html(s.note)}</p>` : ""}
        <p class="history-meta">${statusLabels[s.status]} · ${s.knowable_from ? "Public from " + html(when(s.knowable_from)) : "Public date not established"} · Sources ${refs(s.source_ids)}${state ? " · " + state : ""}</p>${plan}</div></li>`;
  }).join("");
  const count = (state: string) => e.stages.filter((s) => s.as_of_state === state).length;
  // Every stage falls in exactly one sentence, so the sentences always add up to the stage count.
  const verb = (n: number, one: string, many: string) => (n === 1 ? one : many);
  const asOfParts: [number, string][] = [
    [count("underway"), "of them " + "{was} still under way."],
    [count("not_yet_knowable"), "had happened but {was} not public until later."],
    [count("public_date_unknown"), "had happened but {has} no dated public source."],
    [count("planned"), "{was} announced as planned but not yet shown to have happened."],
    [count("within_bounds"), "{was} dated only to a period that includes this day and not yet shown to have happened."],
    [count("after"), "had not yet happened."],
    [count("undated"), "{has} no date."],
  ];
  const asOfSummary = (asOf: string) => {
    const shown = count("occurred") + count("underway");
    const rest = asOfParts.filter(([n]) => n > 0).map(([n, text]) =>
      ` ${n} ${text.replace("{was}", verb(n, "was", "were")).replace("{has}", verb(n, "has", "have"))}`).join("");
    return `<strong>${shown} of ${e.stages.length}</strong> ${verb(e.stages.length, "stage was", "stages were")} public on ${html(when(asOf))}.${rest}`;
  };
  const evidence = e.competing_evidence.length ? `<h2>Competing evidence</h2><ul class="history-evidence">${e.competing_evidence.map((c) =>
    `<li><p>${html(c.claim)}</p><p class="history-meta">${html(c.resolution)} · Sources ${refs(c.source_ids)}</p></li>`).join("")}</ul>` : "";
  const orgs = e.organizations.length ? `<h2>Organizations</h2><ul class="history-orgs">${e.organizations.map((o) =>
    `<li><strong>${html(o.name)}</strong> <span>${html(o.role[0]!.toUpperCase() + o.role.slice(1))}${o.ein ? " · EIN " + html(o.ein) : ""}${o.ccn ? " · CCN " + html(o.ccn) : ""}</span></li>`).join("")}</ul>` : "";
  const research = (["finding", "site_relationship"] as const).map((kind) => {
    const links = e.related_research.filter((r) => r.kind === kind);
    if (!links.length) return "";
    const caption = kind === "site_relationship" ? `<p class="rr-meta">These name the hospital, for example as a study site. They are not evidence about this change or about current access.</p>` : "";
    return `<h3>${kind === "finding" ? "Findings" : "Site relationships"}</h3>${caption}<ul class="history-research" data-kind="${kind}">${e.related_research.filter((r) => r.kind === kind).map((r) =>
      `<li>${researchLink(r.ref, r.note || r.ref)} <small>${html(researchLabels[kind])} · ${link(url({ research: r.ref }), "linked events")}</small></li>`).join("")}</ul>`;
  }).join("");
  const sourceAsOf = (s: HistoryEvent["sources"][number]) => !e.as_of ? "" : s.as_of_public === false ? ` · Published after ${html(when(e.as_of))}` : s.as_of_public === null ? " · Publication date not established" : "";
  const sources = `<h2>Sources</h2><ol class="history-sources">${e.sources.map((s) =>
    `<li id="source-${html(s.source_id)}">${externalLink(s.url, s.title)} <span>${html(s.publisher)}${s.published ? " · " + html(when(s.published, s.published.length === 4 ? "year" : s.published.length === 7 ? "month" : "day")) : ""}${s.locator ? " · " + html(s.locator) : ""}${s.access === "link-only" ? " · Link only" : ""}${sourceAsOf(s)}</span></li>`).join("")}</ol>`;
  const asOfForm = `<form class="history-asof" action="${base}" method="get"><input type="hidden" name="view" value="history"><input type="hidden" name="event" value="${html(e.event_id)}">
    <label>As of <input type="date" name="as_of" value="${html(e.as_of ?? "")}"></label><button class="button" type="submit">Show</button>${e.as_of ? link(eventPage(e.event_id), "All stages") : ""}</form>
    ${e.as_of ? `<p class="history-asof-result">${asOfSummary(e.as_of)}</p>
    <p class="history-meta history-asof-note">The summary, notes and sources are the full record as reviewed on ${html(when(e.reviewed.date))}, including information made public later; stages not public on ${html(when(e.as_of))} are marked.</p>` : ""}`;
  const endpoint = api + "/" + encodeURIComponent(e.event_id);
  const exportQuery = e.as_of ? { as_of: e.as_of } : {};
  return { status: 200, title: e.title, content: `<div class="rr-view history-view history-event">
    <p class="record-kind">${link(url({}), "Institutional history")} · ${html(categoryLabels[e.category])}</p>
    <h1>${html(e.title)}</h1>
    <p class="history-summary">${html(e.summary)}</p>
    <dl class="history-sites">
      <div><dt>Original site</dt><dd>${sites(original(e), "Not recorded")}</dd></div>
      <div><dt>Receiving site</dt><dd>${sites(receiving(e), "None recorded")}</dd></div>
      ${context.length ? `<div><dt>Related site</dt><dd>${sites(context, "")}</dd></div>` : ""}
      <div><dt>County</dt><dd>${counties}</dd></div>
      <div><dt>Earliest public evidence</dt><dd>${e.knowable_from ? html(when(e.knowable_from)) : "Not established"}</dd></div>
    </dl>
    ${asOfForm}
    ${chart(e)}
    <h2>Stages</h2><ol class="history-stages">${stages}</ol>
    ${evidence}${orgs}
    ${research ? `<h2>Related research</h2>${research}` : ""}
    ${sources}
    <details class="history-details"><summary>Cite this event</summary><p class="history-cite">${html(e.citation)}</p></details>
    <p>${link(url({ ...exportQuery, format: "csv" }, endpoint), "Timeline CSV")} · ${link(url(exportQuery, endpoint), "JSON")}</p>
  </div>` };
}

/** /discover/data?view=history[&event=ID] */
export async function historyView(db: CommonsDb, params: URLSearchParams, origin = "") {
  const id = params.get("event");
  return id !== null ? eventView(db, id, params, origin) : listView(db, params, origin);
}

/** The history section of a hospital site profile. Empty when no published event names the site. */
export async function siteHistory(db: CommonsDb, site: string) {
  let filters: HistoryFilters;
  try {
    filters = { ...historyFilters(new URLSearchParams({ site })), size: 20 };
  } catch {
    return ""; // Not a roster site ID, so no event can name it.
  }
  const result = await historyEvents(db, filters);
  if (!result.total) return "";
  return `<section id="history" class="history-site"><h3>Institutional history</h3>
    <ol class="history-events">${result.events.map((e) => eventRow(e, site)).join("")}</ol>
    <p class="history-links">${link(url({ site }), result.total > result.events.length ? `All ${result.total} events` : "Timeline for this site")} · ${link(url({ site, format: "csv" }, api), "CSV")}</p></section>`;
}
