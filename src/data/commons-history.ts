import type { CommonsDb } from "./commons";
import { countyNames, QueryError, toCsv } from "./commons-query";

// Reviewed institutional history (migrations-data/0008_institutional_history.sql). Each event is
// read as one row whose `record` holds the published record; the narrow tables only select events.

export const historyRoute = "/history";
export const historyPath = "/discover/data?view=history";
const commons = "/discover/data";

export const categoryLabels = {
  closure: "Closure", emergency: "Emergency care", maternity: "Maternity care", inpatient: "Inpatient care",
  ownership: "Ownership", network: "Insurance network", capacity: "Capacity", name: "Name change",
  "finance-components": "Financial components", other: "Other change",
} as const;
export const stageLabels = {
  announcement: "Announcement", service_change: "Service change", last_patient: "Last patient",
  provider_termination: "Provider termination", property_sale: "Property sale", contract_succession: "Contract succession",
  reinstatement: "Reinstatement", name_change: "Name change", other: "Other milestone",
} as const;
export const serviceLabels = {
  emergency: "Emergency care", inpatient: "Inpatient care", maternity: "Maternity care",
  outpatient: "Outpatient care", all: "All services", other: "Other services",
} as const;
export const roleLabels = {
  affected: "Original site", predecessor: "Original site", receiving: "Receiving site", successor: "Receiving site", context: "Related site",
} as const;
export const researchLabels = { finding: "Finding", site_relationship: "Site relationship" } as const;
// What one stage looked like on an as_of date. Only "occurred" and "underway" rest on evidence that was
// public by then; the others use the full retrospective record to say what was not yet known.
export const asOfStates = {
  occurred: "Had happened, and evidence of it was public",
  underway: "Under way, and evidence of it was public",
  planned: "Announced as planned; not yet shown to have happened",
  within_bounds: "Dated only to a period that includes this date; not yet shown to have happened",
  not_yet_knowable: "Had happened or begun, but was not yet public",
  public_date_unknown: "Had happened or begun; no documented public date, so not counted as public",
  after: "Had not yet happened", undated: "Undated",
} as const;
/** States that rest on evidence public by the as_of date. */
export const publicAsOf = new Set<AsOfState>(["occurred", "underway"]);

type Category = keyof typeof categoryLabels;
type Service = keyof typeof serviceLabels;
export type AsOfState = keyof typeof asOfStates;
export type HistorySite = { site_id: string | null; name: string; role: keyof typeof roleLabels; roster_match: boolean };
type Precision = "day" | "month" | "year";
/** An intended effective date announced before the stage, with the date that plan became public. Never evidence that it happened. */
export type HistoryPlan = {
  date_start: string; date_end: string | null; precision: Precision; date_low: string; date_high: string;
  knowable_from: string | null; source_ids: string[]; note: string | null;
};
export type HistoryStage = {
  stage: keyof typeof stageLabels; service: Service; site_id: string | null;
  // point: happened once, on a day within date_low..date_high. interval: ongoing from date_low to date_high.
  date_kind: "point" | "interval"; date_start: string | null; date_end: string | null; precision: Precision;
  date_low: string | null; date_high: string | null; began_by: string | null;
  // When evidence that the stage happened became public. A plan's date never counts.
  knowable_from: string | null; planned: HistoryPlan | null;
  status: "confirmed" | "reported" | "disputed"; source_ids: string[]; note: string | null;
  evidence_reports_occurrence: string | null;
  as_of_state?: AsOfState; as_of_public?: boolean; as_of_plan_public?: boolean;
};
export type HistorySource = {
  source_id: string; title: string; publisher: string; url: string; published: string | null; locator: string;
  access: "open" | "link-only"; retrieved: string | null; as_of_public?: boolean | null;
};
export type HistoryRecord = {
  event_id: string; category: Category; change: string; summary: string; county_fips: string[];
  sites: HistorySite[]; organizations: { name: string; role: string; ein: string | null; ccn: string | null }[];
  stages: HistoryStage[]; competing_evidence: { claim: string; source_ids: string[]; resolution: string }[];
  sources: HistorySource[]; related_research: { kind: keyof typeof researchLabels; ref: string; note: string | null }[];
  reviewed: { date: string };
};
export type HistoryEvent = HistoryRecord & {
  title: string;
  date_low: string | null; date_high: string | null; knowable_from: string | null; page: string; api: string; citation: string;
  as_of?: string; as_of_note?: string;
};

const limits = { size: 200, defaultSize: 50, page: 1000, text: 500 };
const sitePattern = /^[a-z]{2}:[A-Za-z0-9._-]{1,120}$/;
const eventPattern = /^[a-z0-9][a-z0-9:._-]{0,159}$/;
const fullDate = /^\d{4}-\d{2}-\d{2}$/;
const partialDate = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;

/** Parameters the history routes read, documented in /api/data/v1/_mapping. */
export const historyParameters = {
  site: "Roster site ID from the hospital coverage matrix, such as pa:037201. Events naming the site in any role (original, receiving or related).",
  county: "County FIPS code or name, one of the nine regional counties.",
  service: `Only events with a stage for this service: ${Object.keys(serviceLabels).join(", ")}.`,
  category: `Event category: ${Object.keys(categoryLabels).join(", ")}.`,
  stage: `Only events with a stage of this kind: ${Object.keys(stageLabels).join(", ")}.`,
  research: "Exact related-research reference, to find the events a study, paper or finding is linked to.",
  as_of: "YYYY-MM-DD. Only events with a stage shown by evidence public on or before this date (knowable_from) to have happened or be under way. A plan, a date range that merely includes this date, or a stage without a documented public date never counts. With site, a site that has stages of its own needs one of them (or an event-wide stage) to qualify. Every stage carries as_of_state and as_of_public, and every source as_of_public; the record itself stays the full retrospective one.",
  date_from: "YYYY, YYYY-MM or YYYY-MM-DD. Only events with a stage whose date range reaches this date or later.",
  date_to: "YYYY, YYYY-MM or YYYY-MM-DD. Only events with a stage whose date range starts by this date.",
  format: "json (default) or csv. CSV has one row per stage with its date kind, sources cited, knowable_from date and any announced plan; with as_of, also as_of_state, as_of_public and the sources not yet public on that date.",
  page: `1-based page number, at most ${limits.page}.`,
  size: `Events per page, 1 to ${limits.size} (default ${limits.defaultSize}).`,
} as const;

export function historyMapping() {
  return {
    description: "Reviewed changes at hospital sites: announcements, service changes, last patients, provider terminations, property sales and contract successions as separate dated stages, with original and receiving sites, competing evidence, the date each stage was knowable, and cited sources.",
    routes: { list: "/api/data/v1/history", event: "/api/data/v1/history/{event_id}" },
    parameters: historyParameters,
    event_parameters: ["as_of", "format"],
    categories: Object.keys(categoryLabels), stages: Object.keys(stageLabels), services: Object.keys(serviceLabels),
    as_of_states: asOfStates,
    precision: "Stage dates keep the reviewed precision (day, month or year). date_low and date_high widen a date to its precision for filtering.",
    date_kind: "point: the stage happened once, on a day known only to lie within date_low..date_high, so a date inside that range cannot show it had happened. interval: the stage was ongoing from date_low to date_high. began_by is the first day by which it had certainly happened or begun.",
    planned: "An intended effective date announced in advance (date_start, date_end, precision, date_low, date_high), the sources announcing it and knowable_from, when the plan became public. A plan never shows that a stage happened.",
    knowable_from: "The date evidence that the stage happened became public: the earliest publication date of its cited sources, none of which predates the stage. Null when no such source is dated.",
    evidence_reports_occurrence: "For a point stage whose evidence was published before the last day of its dates: what that evidence reports as already done. Otherwise null.",
    research: "related_research.kind site_relationship only names the hospital (for example a study site); finding is research about the change. They are never merged.",
  };
}

export function missingHistorySchema(error: unknown) {
  return error instanceof Error && /no such table: (?:main\.)?history_/i.test(error.message);
}

async function rows<T>(db: CommonsDb, sql: string, ...values: unknown[]) {
  const statement = db.prepare(sql);
  return (await (values.length ? statement.bind(...values) : statement).all<T>()).results;
}

function bound(value: string, name: string, end: boolean) {
  const match = partialDate.exec(value);
  if (!match) throw new QueryError(`${name} must be YYYY, YYYY-MM or YYYY-MM-DD.`);
  const [, year, month, day] = match;
  const y = Number(year), m = month ? Number(month) : end ? 12 : 1;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const d = day ? Number(day) : end ? last : 1;
  if (m < 1 || m > 12 || d < 1 || d > last) throw new QueryError(`${name} is not a calendar date.`);
  return `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function option<T extends string>(params: URLSearchParams, name: string, allowed: Record<T, unknown>) {
  const value = params.get(name);
  if (value === null || value === "") return undefined;
  if (!Object.hasOwn(allowed, value)) throw new QueryError(`Unknown ${name}. Use one of: ${Object.keys(allowed).join(", ")}.`);
  return value as T;
}

export function countyFips(input: string | null) {
  const key = (input ?? "").trim().toLowerCase().replace(/ county$/, "");
  if (!key) return undefined;
  const fips = Object.keys(countyNames).find((code) => code === key || countyNames[code]!.toLowerCase() === key);
  if (!fips) throw new QueryError("Unknown county. Use one of the nine regional counties.");
  return fips;
}

export function historyFilters(params: URLSearchParams) {
  const site = params.get("site") || undefined;
  if (site && !sitePattern.test(site)) throw new QueryError("Invalid site. Use a roster site ID such as pa:037201.");
  const research = params.get("research") || undefined;
  if (research && (research.length > limits.text || /[\u0000-\u001f\u007f]/.test(research))) throw new QueryError("Invalid research reference.");
  const asOf = params.get("as_of") || undefined;
  if (asOf && (!fullDate.test(asOf) || bound(asOf, "as_of", false) !== asOf)) throw new QueryError("as_of must be a date, YYYY-MM-DD.");
  const from = params.get("date_from") ? bound(params.get("date_from")!, "date_from", false) : undefined;
  const to = params.get("date_to") ? bound(params.get("date_to")!, "date_to", true) : undefined;
  if (from && to && from > to) throw new QueryError("date_from must not be after date_to.");
  const number = (name: string, fallback: number, max: number) => {
    const raw = params.get(name);
    if (raw === null || raw === "") return fallback;
    if (!/^\d{1,4}$/.test(raw) || Number(raw) < 1 || Number(raw) > max) throw new QueryError(`${name} must be between 1 and ${max}.`);
    return Number(raw);
  };
  return {
    site, county: countyFips(params.get("county")), research, as_of: asOf, date_from: from, date_to: to,
    service: option(params, "service", serviceLabels), category: option(params, "category", categoryLabels),
    stage: option(params, "stage", stageLabels),
    page: number("page", 1, limits.page), size: number("size", limits.defaultSize, limits.size),
  };
}
export type HistoryFilters = ReturnType<typeof historyFilters>;

// A source dated only to a month or year is certainly public by the end of that period ("-31" and "-12-31" sort
// after every real day of it).
const publishedBy = (published: string) => published.length === 10 ? published : published.length === 7 ? published + "-31" : published + "-12-31";
const planPublic = (stage: HistoryStage, asOf: string) => Boolean(stage.planned?.knowable_from && stage.planned.knowable_from <= asOf);

/** One stage on a date: what evidence public by then showed, using the full record only to say what was not yet known. */
export function stateAt(stage: HistoryStage, asOf: string): AsOfState {
  if (!stage.date_low || !stage.date_high) return "undated";
  // Public evidence that it had happened (never a plan). Its sources postdate the stage's first possible day.
  if (stage.knowable_from && stage.knowable_from <= asOf && stage.date_low <= asOf)
    return stage.date_kind === "interval" && asOf <= stage.date_high ? "underway" : "occurred";
  if (asOf < stage.date_low) return planPublic(stage, asOf) ? "planned" : "after";
  // Inside the window of an imprecise point the full record cannot say it had happened yet.
  if (asOf >= (stage.began_by ?? stage.date_high)) return stage.knowable_from ? "not_yet_knowable" : "public_date_unknown";
  return planPublic(stage, asOf) ? "planned" : "within_bounds";
}

export const eventPage = (id: string, asOf?: string) => `${commons}?${new URLSearchParams({ view: "history", event: id, ...(asOf ? { as_of: asOf } : {}) })}`;
export const sitePage = (id: string) => `${commons}?${new URLSearchParams({ view: "hospital-coverage", site: id })}#site-checklist`;

export const asOfNote = (asOf: string, reviewed: string) =>
  `The summary, notes, stages and sources are the full record as reviewed on ${reviewed}, including information made public after ${asOf}. as_of_state and as_of_public say what was public on ${asOf}.`;

// change is a data code (acute_care_hospital_closure); people read it with the sites it happened to.
export function historyTitle(record: Pick<HistoryRecord, "change" | "sites">): string {
  const label = record.change.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
  const original = record.sites.filter((s) => s.role === "affected" || s.role === "predecessor");
  const names = [...new Set((original.length ? original : record.sites).map((s) => s.name))];
  return names.length ? `${label}: ${names.join(" and ")}` : label;
}

function present(record: HistoryRecord, row: { date_low: string | null; date_high: string | null; knowable_from: string | null }, origin: string, asOf?: string): HistoryEvent {
  const page = origin + eventPage(record.event_id);
  const at = (s: HistoryStage) => {
    const state = stateAt(s, asOf!);
    return { ...s, as_of_state: state, as_of_public: publicAsOf.has(state), ...(s.planned ? { as_of_plan_public: planPublic(s, asOf!) } : {}) };
  };
  return {
    ...record,
    ...row,
    stages: asOf ? record.stages.map(at) : record.stages,
    sources: asOf ? record.sources.map((s) => ({ ...s, as_of_public: s.published ? publishedBy(s.published) <= asOf : null })) : record.sources,
    page, api: origin + "/api/data/v1" + historyRoute + "/" + encodeURIComponent(record.event_id),
    title: historyTitle(record),
    citation: `The Valley Desk. “${historyTitle(record)}.” Institutional history, event ${record.event_id}, reviewed ${record.reviewed.date}. ${page}`,
    ...(asOf ? { as_of: asOf, as_of_note: asOfNote(asOf, record.reviewed.date) } : {}),
  };
}

type EventRow = { record: string; date_low: string | null; date_high: string | null; knowable_from: string | null };

function selection(f: HistoryFilters) {
  const where: string[] = [], args: unknown[] = [];
  if (f.site) { where.push("e.id IN (SELECT event_id FROM history_event_sites WHERE site_id=?)"); args.push(f.site); }
  if (f.county) { where.push("e.id IN (SELECT event_id FROM history_event_counties WHERE county_fips=?)"); args.push(f.county); }
  if (f.category) { where.push("e.category=?"); args.push(f.category); }
  if (f.research) { where.push("e.id IN (SELECT event_id FROM history_research_links WHERE ref=?)"); args.push(f.research); }
  // Service, stage kind, date range and as-of date apply to the same stage.
  const stage: string[] = [];
  if (f.service) { stage.push("service=?"); args.push(f.service); }
  if (f.stage) { stage.push("stage=?"); args.push(f.stage); }
  if (f.date_to) { stage.push("date_low<=?"); args.push(f.date_to); }
  if (f.date_from) { stage.push("date_high>=?"); args.push(f.date_from); }
  // Only public evidence that a stage happened counts; a plan's date never does (knowable_from excludes plans).
  if (f.as_of) { stage.push("date_low<=? AND knowable_from IS NOT NULL AND knowable_from<=?"); args.push(f.as_of, f.as_of); }
  if (stage.length) where.push(`e.id IN (SELECT event_id FROM history_stages WHERE ${stage.join(" AND ")})`);
  // A site's own later stage cannot tie an earlier event to it: when the site has stages of its own, one of
  // them (or an event-wide stage) must have been public by as_of.
  if (f.site && f.as_of) {
    where.push(`(NOT EXISTS (SELECT 1 FROM history_stages o WHERE o.event_id=e.id AND o.site_id=?)
      OR e.id IN (SELECT event_id FROM history_stages WHERE (site_id=? OR site_id IS NULL) AND date_low<=? AND knowable_from IS NOT NULL AND knowable_from<=?))`);
    args.push(f.site, f.site, f.as_of, f.as_of);
  }
  return { where: where.length ? "WHERE " + where.join(" AND ") : "", args };
}

/** One page of published events, newest stage dates first. An uninstalled schema reads as no events. */
export async function historyEvents(db: CommonsDb, f: HistoryFilters, origin = "") {
  const { where, args } = selection(f);
  try {
    const [total] = await rows<{ n: number }>(db, `SELECT COUNT(*) AS n FROM history_events e ${where}`, ...args);
    const found = await rows<EventRow>(db,
      `SELECT e.record,e.date_low,e.date_high,e.knowable_from FROM history_events e ${where}
       ORDER BY e.date_low IS NULL,e.date_low DESC,e.id LIMIT ? OFFSET ?`, ...args, f.size, (f.page - 1) * f.size);
    const events = found.map(({ record, ...row }) => present(JSON.parse(record) as HistoryRecord, row, origin, f.as_of));
    const n = total?.n ?? 0;
    return { total: n, page: f.page, size: f.size, next_page: f.page * f.size < n ? f.page + 1 : null, events };
  } catch (error) {
    if (missingHistorySchema(error)) return { total: 0, page: f.page, size: f.size, next_page: null, events: [] as HistoryEvent[] };
    throw error;
  }
}

export async function historyEvent(db: CommonsDb, id: string, origin = "", asOf?: string) {
  if (!eventPattern.test(id)) return undefined;
  try {
    const [row] = await rows<EventRow>(db, "SELECT record,date_low,date_high,knowable_from FROM history_events WHERE id=?", id);
    if (!row) return undefined;
    const { record, ...dates } = row;
    return present(JSON.parse(record) as HistoryRecord, dates, origin, asOf);
  } catch (error) {
    if (missingHistorySchema(error)) return undefined;
    throw error;
  }
}

// The date model's columns follow the original ones, so a column's position never changes.
export const historyCsvColumns = [
  "event_id", "event_page", "category", "change", "county_fips", "counties", "stage_position", "stage", "stage_label", "service",
  "site_id", "site_name", "site_role", "date_start", "date_end", "precision", "date_low", "date_high", "knowable_from", "status",
  "as_of", "as_of_state", "note", "original_sites", "receiving_sites", "source_ids", "citations", "competing_evidence", "reviewed_date", "citation",
  "date_kind", "began_by", "planned_date_start", "planned_date_end", "planned_precision", "planned_knowable_from", "planned_citations",
  "as_of_public", "as_of_plan_public", "as_of_later_sources", "title",
] as const;

export function cite(source: HistorySource) {
  return `${source.title}. ${source.publisher}${source.published ? ", " + source.published : ""}. ${source.url}${source.locator ? " (" + source.locator + ")" : ""}`;
}

const yesNo = (value: boolean | undefined) => value === undefined ? "" : value ? "yes" : "no";

export function historyCsv(events: HistoryEvent[]) {
  const out: Record<string, unknown>[] = [];
  for (const e of events) {
    const sources = new Map(e.sources.map((s) => [s.source_id, s]));
    const citations = (ids: string[]) => ids.map((id) => sources.get(id)).filter(Boolean).map((x) => cite(x!)).join(" | ");
    // Sources of a stage or its plan that were not yet public (or have no publication date) on the as_of date.
    const later = (s: HistoryStage) => e.as_of ? [...s.source_ids, ...(s.planned?.source_ids ?? [])].filter((id) => !sources.get(id)?.as_of_public).join(";") : "";
    const names = (roles: string[]) => e.sites.filter((s) => roles.includes(s.role)).map((s) => s.name + (s.site_id ? ` (${s.site_id})` : "")).join("; ");
    e.stages.forEach((s, i) => {
      const site = e.sites.find((x) => x.site_id && x.site_id === s.site_id);
      out.push({
        event_id: e.event_id, event_page: e.page, category: e.category, change: e.change, title: e.title, county_fips: e.county_fips.join(";"),
        counties: e.county_fips.map((c) => countyNames[c]).join(";"), stage_position: i + 1, stage: s.stage, stage_label: stageLabels[s.stage],
        service: s.service, site_id: s.site_id, site_name: site?.name, site_role: site?.role, date_kind: s.date_kind, date_start: s.date_start, date_end: s.date_end,
        precision: s.precision, date_low: s.date_low, date_high: s.date_high, began_by: s.began_by, knowable_from: s.knowable_from, status: s.status,
        planned_date_start: s.planned?.date_start, planned_date_end: s.planned?.date_end, planned_precision: s.planned?.precision,
        planned_knowable_from: s.planned?.knowable_from, planned_citations: s.planned ? citations(s.planned.source_ids) : "",
        as_of: e.as_of, as_of_state: s.as_of_state, as_of_public: yesNo(s.as_of_public), as_of_plan_public: yesNo(s.as_of_plan_public),
        as_of_later_sources: later(s), note: s.note, original_sites: names(["affected", "predecessor"]),
        receiving_sites: names(["receiving", "successor"]), source_ids: s.source_ids.join(";"),
        citations: citations(s.source_ids),
        competing_evidence: e.competing_evidence.map((c) => `${c.claim} Resolution: ${c.resolution}`).join(" | "),
        reviewed_date: e.reviewed.date, citation: e.citation,
      });
    });
  }
  return toCsv(out, [...historyCsvColumns]);
}

const headers = { "access-control-allow-origin": "*", "cache-control": "no-store", "x-robots-tag": "noindex" };

/** GET /api/data/v1/history and /api/data/v1/history/{event_id}, as JSON or CSV. */
export async function historyApi(db: CommonsDb, route: string, params: URLSearchParams, origin: string) {
  const format = params.get("format") || "json";
  if (format !== "json" && format !== "csv") throw new QueryError("Choose format=json or format=csv.");
  const csv = (events: HistoryEvent[], name: string) => new Response(historyCsv(events), { headers: { ...headers,
    "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}.csv"` } });
  if (route !== historyRoute) {
    let id = "";
    try { id = decodeURIComponent(route.slice(historyRoute.length + 1)); } catch { /* malformed escapes read as an unknown event */ }
    const asOf = historyFilters(new URLSearchParams(params.get("as_of") ? { as_of: params.get("as_of")! } : {})).as_of;
    const event = await historyEvent(db, id, origin, asOf);
    if (!event) return Response.json({ error: "event_not_found", message: "No published history event has this ID." }, { status: 404, headers });
    return format === "csv" ? csv([event], "valley-history-" + id.replace(/[^a-z0-9-]+/g, "-")) : Response.json({ event }, { headers });
  }
  const filters = historyFilters(params);
  const result = await historyEvents(db, filters, origin);
  if (format === "csv") return csv(result.events, "valley-history");
  const { page: _page, size: _size, ...applied } = filters;
  return Response.json({ ...result, filters: Object.fromEntries(Object.entries(applied).filter(([, v]) => v !== undefined)) }, { headers });
}
