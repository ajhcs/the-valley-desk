import { history } from "./coverage-history";
import type { CommonsDb } from "./commons";
import { coverage, priceLevels, statuses, statusReasons } from "./commons-hospital-coverage";
import { publishedRateSchedules } from "./commons-rate-schedules";
import { all, choose, commonsLink, type Evidence, type Frame, type Row, type Selection } from "./coverage-model";
import { QueryError } from "./commons-query";

const core = ["finance", "prices", "quality", "capacity"];
const profile = [
  { id: "four_domains", label: "Finance, prices, quality and capacity" },
  { id: "finance_prices", label: "Finance and numeric prices" },
  { id: "any_domain", label: "Any reporting domain" },
  { id: "four_and_full", label: "Four domains with a full price file" },
  { id: "full_indexed", label: "Full price file indexed" },
  { id: "live_990", label: "Form 990 organization link" },
  { id: "published_schedule", label: "Published rate comparison" },
  { id: "cms_three_series", label: "Three CMS financial series · 2022–24" },
];

async function financialHistory(db: CommonsDb) {
  // Three fields must belong to one report and fiscal period within each release.
  const ids = [2022, 2023, 2024].flatMap(year =>
    ["net-patient-revenue", "less-total-operating-expense", "net-income-from-service-to-patients"]
      .map(key => `cms-hospital-cost-report-${year}/${key}`));
  return all<{ geo_id: string; release: string; period: string; report: string }>(db, `SELECT o.geo_id, substr(d.id,-4) AS release,
    o.period,o.other AS report FROM observations o JOIN measures m ON m.id=o.measure_id JOIN datasets d ON d.id=m.dataset_id
    WHERE o.measure_id IN (SELECT value FROM json_each(?)) AND o.suppressed=0 AND o.value IS NOT NULL
      AND o.other<>'' AND o.period GLOB '????-??-??/????-??-??' AND o.age='' AND o.race='' AND o.sex=''
      AND NOT EXISTS(SELECT 1 FROM commons_sources h WHERE h.source_id=substr(d.id,10) AND h.active=0)
    GROUP BY o.geo_id,d.id,o.period,o.other HAVING count(DISTINCT o.measure_id)=3`, JSON.stringify(ids));
}

type Site = Awaited<ReturnType<typeof coverage>>["sites"][number];
function hospitalLinksForHistory(site: Site) {
  return Object.values(site.domains).flatMap(c => c.matches.filter(m =>
    m.source_id && m.subject_id && (m.availability === "values" || m.availability === "document"))
    .map(m => ({ subject: m.subject_id!, source: m.source_id!, scope: m.scope })));
}

export async function hospitalFrame(db: CommonsDb, s: Selection): Promise<Frame> {
  // Use the very same publication checks as the site checklist, including held price files.
  const matrix = await coverage(db, new URLSearchParams(), false);
  const domains = matrix.domains.map(({id, label}) => ({ id, label }));
  const questions = [...profile, ...domains];
  const custom = s.question.startsWith("domains:") ? s.question.slice(8).split(",") : [];
  if (custom.length) {
    const selected = domains.filter(d => custom.includes(d.id));
    if (selected.length !== custom.length) throw new QueryError("Choose distinct domains from the hospital checklist.");
    questions.push({ id: s.question, label: "Selected domains · " + selected.map(d => d.label).join(", ") });
  }
  const question = choose(questions, s.question);
  const key = question.id;
  const schedules = key === "published_schedule" ? (await publishedRateSchedules(db)).schedules : [];
  const reports = key === "cms_three_series" ? await financialHistory(db) : [];
  const full = key === "four_and_full" || key === "full_indexed";
  const required = custom.length ? custom : key === "four_domains" || key === "four_and_full" ? core :
    key === "finance_prices" ? core.slice(0, 2) : key === "full_indexed" ? ["prices"] : [key];
  const rows = matrix.sites.filter(site => site.in_hospital_denominator === (s.unit === "hospital")).map((site): Row => {
    const links = hospitalLinksForHistory(site);
    const providers = [...new Set(links.map(l => l.subject).filter(id => /^facility:\d{6}$/.test(id)))];
    const cells: Evidence[] = matrix.domains.map(d => {
      const cell = site.domains[d.id]!;
      const scopes = new Set(cell.matches.filter(m => m.availability === "values" || m.availability === "document")
        .map(m => m.scope.replaceAll("_", " ")));
      return { label: d.label, result: d.id === "prices" && site.price_coverage ? priceLevels[site.price_coverage] : statuses[cell.status],
        reason: statusReasons[cell.status], scope: [...scopes].join(", "), href: commonsLink({ view: "hospital-coverage", site: site.id, domain: d.id }) + "#site-checklist" };
    });
    const matched = matrix.domains.filter(d => site.domains[d.id]?.status === "matched").length;
    let missing = required.filter(k => k === "prices" && full ? site.price_coverage !== "full_indexed" : site.domains[k]?.status !== "matched")
      .map(k => k === "prices" && full ? "Full indexed price file" : matrix.domains.find(d => d.id === k)?.label ?? question.label);
    if (key === "any_domain") missing = matched ? [] : ["A linked value or assessment"];
    if (key === "live_990") missing = links.some(l => l.source === "regional:irs-990-hospital-filings") ? [] : [question.label];
    if (key === "published_schedule") {
      const schedule = schedules.find(r => r.site_id === site.id);
      missing = schedule ? [] : [question.label];
      if (schedule) cells.unshift({ label: schedule.payer, result: schedule.shared_codes + " shared codes",
        period: schedule.hospital_source.date + " and " + schedule.payer_source.date, href: commonsLink({ view: "rate-schedules" }) });
    }
    if (key === "cms_three_series") {
      const providers = new Set(links.filter(l => l.scope === "provider" && l.subject.startsWith("facility:")).map(l => l.subject));
      const eligible = reports.filter(r => providers.has(r.geo_id));
      missing = [...providers].some(id => new Set(eligible.filter(r => r.geo_id === id).map(r => r.release)).size === 3)
        ? [] : ["Three complete releases for one linked provider"];
      cells.unshift(...eligible.map(r => ({ label: "CMS " + r.release + " · report " + r.report, scope: r.geo_id,
        period: r.period, result: "Three fields", href: commonsLink({ measure: "cms-hospital-cost-report-" + r.release + "/net-patient-revenue",
          geo_id: r.geo_id, period: r.period, other: r.report }) })));
    }
    const cell = site.domains[custom.length === 1 ? custom[0]! : key];
    const found = !missing.length;
    const excluded = required.some(k => site.domains[k]?.status === "not_applicable");
    const held = required.some(k => site.domains[k]?.status === "held");
    const result = cell ? statuses[cell.status] : key === "any_domain" ? matched + " domains" :
      key === "full_indexed" && site.price_coverage ? priceLevels[site.price_coverage] :
      required.length > 1 ? `${required.length - missing.length} of ${required.length} matched` : found ? "Matched" : "No verified match";
    return { id: site.id, name: site.name, county: site.county_fips, found, missing: excluded || held ? [] : missing, result,
      context: [site.city, site.state, site.zip, site.facility_type, ...providers.map(id => "CCN " + id.slice(9)), !site.in_hospital_denominator && site.status].filter(Boolean).join(" · "),
      keywords: [site.address, ...links.map(l => l.subject)].join(" "), evidence: cells,
      href: commonsLink({ view: "hospital-coverage", site: site.id }) + "#site-checklist",
      next: excluded ? "Outside program scope. Seek a measure designed for this facility type." :
        held ? "Evidence withheld. Check release eligibility before use." :
        missing.length ? "Verify the reporting unit, period and a source for " + missing.join(", ") + "." :
        "Confirm time periods and campus membership before combining reports. Disclosed rates cannot establish payments." };
  });
  const target = s.id && matrix.sites.find(r => r.id === s.id && (!s.county || r.county_fips === s.county)
    && r.in_hospital_denominator === (s.unit === "hospital"));
  const tracks = new Map(matrix.sources.map(source => [source.id, source.track]));
  return { questions, question, domains, rows, history: target ? await history(db,
    hospitalLinksForHistory(target).map(link => ({ ...link, track: tracks.get(link.source) }))) : undefined,
    description: custom.length ? "Requires a linked value or assessment in each selected domain. Publisher lookups alone do not count." :
      key === "cms_three_series" ? "Net patient revenue, operating expense and service income on one report per release for the same provider." :
      key === "published_schedule" ? "An active comparison of published rate schedules linked to this site." :
      key === "live_990" ? "An active IRS hospital filing linked to the site. Amounts cover the filing organization." :
      "A match needs a linked value or assessment. Publisher lookups alone do not count.",
    limitation: (s.unit === "hospital" ? "Each inpatient site counts once by physical address." : "These roster entries are outside the inpatient count.") +
      " A shared provider or organization can cover several campuses. A match does not establish a campus margin or a common fiscal year." };
}
