import type { history } from "./coverage-history";
import type { CommonsDb } from "./commons";
import { countyNames, datasetCountyNames, QueryError } from "./commons-query";

export const units = {
  hospital: "Hospitals", county: "Counties", municipality: "Municipalities", tract: "Census tracts",
  institution: "Institutions", organization: "Organizations", service: "Service sites", other: "Other roster sites",
};
export type Unit = keyof typeof units;
export type Choice = { id: string; label: string };
export type Selection = {
  unit: Unit; county: string; question: string; period: string; q: string; show: string;
  page: number; id: string; find: string; list: string;
};
// The ACS loader combines annual and five-year products in each measure.
export function acsEstimateScope(period: string) {
  if (/^\d{4}$/.test(period)) return "ACS one-year estimate";
  const span = /^(\d{4})-(\d{4})$/.exec(period);
  return span && Number(span[2]) - Number(span[1]) === 4 ? "ACS five-year estimate" : "ACS estimate";
}

export const pageSize = 12;
export const associationCounties: Record<string, string> = {
  ...datasetCountyNames("regional:irs-990-hospital-filings"), unassigned: "County unassigned",
};

export function selection(params: URLSearchParams): Selection {
  function read(key: string, max = 200) {
    const text = (params.get(key) || "").trim();
    if (text.length > max || /[\x00-\x1f\x7f]/.test(text)) throw new QueryError("Invalid coverage filter.");
    return text;
  }
  const unit = read("unit") || "hospital";
  const name = read("county").toLowerCase();
  const allowed = unit === "organization" ? associationCounties : countyNames;
  const county = name && Object.keys(allowed).find(k => name === k || allowed[k]!.toLowerCase() === name);
  const show = read("show"), page = Number(read("page") || 1);
  if (!Object.hasOwn(units, unit) || county === undefined || !["", "found", "gaps", "one"].includes(show)
    || !Number.isInteger(page) || page < 1 || page > 100000)
    throw new QueryError("Choose a regional county, a research unit and a valid results page.");
  // Both submit buttons use the same location and status controls. The preset
  // button deliberately ignores any boxes left checked in the custom panel.
  const apply = read("apply");
  let question = apply === "domains" ? "custom" : read("question", 300);
  const required = apply === "question" ? [] : [...new Set(params.getAll("require"))];
  if (required.length || question === "custom") {
    if (!["hospital", "other"].includes(unit) || question && question !== "custom" ||
        !required.length || required.length > 12 || required.some(k => !/^[a-z_-]{1,30}$/.test(k)))
      throw new QueryError("Choose one or more hospital reporting domains.");
    question = "domains:" + required.join(",");
  }
  return { unit: unit as Unit, county, page, show, question, period: read("period"),
    id: read("id", 600), q: read("q", 120), find: read("find", 100), list: read("list") };
}
export function choose(choices: Choice[], id: string) {
  const question = id ? choices.find(q => q.id === id) : choices[0];
  if (!question) throw new QueryError("This question is unavailable for the selected geography or source. Choose another question.");
  return question;
}
export type Evidence = {
  reason?: string;
  label: string; result: string; href?: string; scope?: string; period?: string; source?: string;
  value?: number; low?: number | null; high?: number | null; unit?: string; interval?: string;
};
export type Row = {
  id: string; name: string; county: string; context: string; found: boolean; result: string;
  missing: string[]; next: string; evidence: Evidence[]; href?: string; keywords?: string;
};
export type Source = { title: string; publisher: string; notice: string; citation: string; source_url: string;
  loaded: string; source_updated: string | null; revision: string; id: string };
export type Group = { county: string; total: number; found: number };
export type Frame = {
  details?: (row: Row) => Row;
  questions: Choice[]; question: Choice; description: string; limitation: string; rows: Row[];
  outside?: string; referenceOnly?: boolean;
  history?: Awaited<ReturnType<typeof history>>;
  sources?: Source[]; periods?: string[]; lists?: Choice[]; suggestions?: Choice[]; domains?: Choice[];
  listCounts?: { id: string; total: number; found: number }[];
  // Large publisher lists use SQL aggregation and pagination.
  paged?: { groups: Group[]; count: number };
};

export async function all<T>(db: CommonsDb, sql: string, ...args: (string | number)[]) {
  const statement = db.prepare(sql);
  return (await (args.length ? statement.bind(...args) : statement).all<T>()).results;
}
export function commonsLink(fields: Record<string, string>) {
  return "/discover/data?" + new URLSearchParams(fields);
}

function group(county: string, rows: Row[]): Group {
  return { county, total: rows.length, found: rows.filter(r => r.found).length };
}

/** County shares always use the complete frame. Searching and filtering only narrow the list. */
export function summarize(frame: Frame, s: Selection, exportAll = false) {
  const { rows, paged, details, ...meta } = frame;
  const counties = Object.keys(countyNames).map(code => paged
    ? paged.groups.find(g => g.county === code) ?? group(code, [])
    : group(code, rows.filter(r => r.county === code)));
  const selected = rows.filter(r => !s.county || s.county === (r.county || "unassigned"));
  const summary = paged ? paged.groups.filter(g => !s.county || s.county === g.county)
    .reduce((a, b) => ({ county: s.county, total: a.total + b.total, found: a.found + b.found }), group(s.county, []))
    : group(s.county, selected);
  const query = s.q.toLowerCase();
  const terms = query.split(/\s+/);
  // "Site 1" must not match every site whose unrelated provider number contains 1.
  // Keep all identically named locations so a name never resolves an ambiguous identity.
  const exact = !paged && query ? selected.filter(r => r.name.toLowerCase() === query ||
    r.id.toLowerCase() === query || r.context.toLowerCase() === query) : [];
  const candidates = exact.length ? exact : selected;
  const filtered = paged ? selected : candidates.filter(r => {
    if (s.id && r.id !== s.id) return false;
    if (s.show === "found" && !r.found || s.show === "gaps" && r.found || s.show === "one" && r.missing.length !== 1) return false;
    const text = [r.name, r.context, r.id, r.keywords, countyNames[r.county]].join(" ").toLowerCase();
    return terms.every(word => text.includes(word));
  });
  const priorities = new Map<string, { need: string; gaps: number; sole_gap: number }>();
  // A paged frame supplies the complete field counts separately, even on a filtered page.
  for (const row of paged ? [] : selected) {
    for (const need of row.missing) {
      const entry = priorities.get(need) ?? { need, gaps: 0, sole_gap: 0 };
      entry.gaps++;
      if (row.missing.length === 1) entry.sole_gap++;
      priorities.set(need, entry);
    }
  }
  if (paged && summary.found < summary.total) {
    const n = summary.total - summary.found;
    priorities.set("service", { need: frame.question.label, gaps: n, sole_gap: n });
  }
  const start = (s.page - 1) * pageSize;
  if (exportAll && (paged || filtered.length > 5000)) throw new QueryError("Use page exports for this selection.");
  return { ...meta, filters: s, summary, counties, priorities: [...priorities.values()].sort((a, b) =>
    b.sole_gap - a.sole_gap || b.gaps - a.gaps || a.need.localeCompare(b.need)),
    total: paged?.count ?? filtered.length, page_size: pageSize,
    rows: (paged || exportAll ? filtered : filtered.slice(start, start + pageSize)).map(item => {
      const { keywords: _, ...row } = details ? details(item) : item;
      return row;
    }) };
}
