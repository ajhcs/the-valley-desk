import { cachedProjection } from "../ingest/public-projection-cache";
import { commonsVersion } from "./commons-version";
import type { CommonsDb } from "./commons";
import { recordTrackLabel } from "./commons-records-view";
import { countyNames, QueryError } from "./commons-query";
import { serviceSiteIds, siteTitles } from "./service-sites";
import { all, choose, commonsLink, pageSize, type Frame, type Group, type Row, type Selection, type Source } from "./coverage-model";

type Subject = { id: string; name: string; county: string; kind: string; reported: number; suppressed: number;
  first: string | null; last: string | null; total: number };

const subjectFilter = "r.subject_type NOT IN ('county','publisher','bond-issue','organization-return','research-project','hospital_price_file')";

// Every caller checks the source revisions and correction generation before sharing.
const keptSeconds = 86_400;

type OrganizationKind = { track: string; kind: string };

async function organizationKinds(db: CommonsDb) {
  try {
    // Seek once per source and distinct type. Scanning every record solely
    // to discover its type reads the same categories thousands of times.
    return await all<OrganizationKind>(db, `WITH RECURSIVE kinds(track,source_id,subject_type) AS (
      SELECT s.track,s.source_id,(SELECT min(r.subject_type)
        FROM commons_records r INDEXED BY commons_records_source_kind
        WHERE r.track=s.track AND r.source_id=s.source_id)
      FROM commons_sources s WHERE s.active=1
      UNION ALL
      SELECT k.track,k.source_id,(SELECT min(r.subject_type)
        FROM commons_records r INDEXED BY commons_records_source_kind
        WHERE r.track=k.track AND r.source_id=k.source_id AND r.subject_type>k.subject_type)
      FROM kinds k WHERE k.subject_type IS NOT NULL
    )
    SELECT DISTINCT r.track,r.subject_type AS kind FROM kinds r
    WHERE ${subjectFilter} ORDER BY r.track`);
  } catch (error) {
    if (!/no such index: commons_records_source_kind\b/i.test(String(error))) throw error;
    return all<OrganizationKind>(db, `SELECT DISTINCT r.track,r.subject_type AS kind
      FROM commons_records r JOIN commons_sources s USING(track,source_id)
      WHERE s.active=1 AND ${subjectFilter} ORDER BY r.track`);
  }
}

/** Every subject and county with its totals. Read live, this is about a million rows and holds up the whole
 * database for seconds, so ops/stored_answers.py keeps short lines for each source. Lines count only while their
 * version is the source's current one; a source without current lines is read live in the same statement.
 * Preserve the county on the evidence, including unknown. Never match on text names. */
function subjectsSql(stored: boolean) {
  const current = (track: string, id: string, s: string) => `EXISTS (SELECT 1 FROM stored_sources k WHERE k.answer='organizations'
      AND k.track=${track} AND k.source_id=${id} AND k.revision IS ${s}.revision AND k.loaded IS ${s}.loaded AND k.row_count IS ${s}.row_count)`;
  const source = current("s.track", "s.source_id", "s"), dataset = current("''", "d.id", "d");
  const active = "substr(d.id,10) NOT IN (SELECT source_id FROM commons_sources WHERE active=0)";
  // Filter to eligible geo IDs and group observations before looking up names.
  // The unary + keeps the observation lookup on the measure prefix of its key.
  return `WITH eligible_geographies AS MATERIALIZED (
    SELECT id,type,name FROM geographies
    WHERE type IN ('facility','filing-organization') AND (?1='' OR type IN (SELECT value FROM json_each(?2)))
  ), observation_subjects AS (
    SELECT o.geo_id,o.county_fips,sum(o.suppressed=0 AND o.value IS NOT NULL) AS reported,
      sum(o.suppressed<>0) AS suppressed,count(*) AS n,
      min(substr(nullif(o.period,''),1,10)) AS period_start,max(substr(nullif(o.period,''),-10)) AS period_end
    FROM datasets d CROSS JOIN measures m ON m.dataset_id=d.id CROSS JOIN observations o ON o.measure_id=m.id
    WHERE ${active}${stored ? ` AND NOT ${dataset}` : ""}
      AND (m.geo_types LIKE '%"facility"%' OR m.geo_types LIKE '%"filing-organization"%')
      AND EXISTS (SELECT 1 FROM eligible_geographies)
      AND +o.geo_id IN (SELECT id FROM eligible_geographies)
    GROUP BY o.geo_id,o.county_fips
  ), subjects AS (
    SELECT r.subject_id AS id,coalesce(r.county_fips,'') AS county,r.subject_type AS kind,
      coalesce(json_extract(fields,'$.facility_name_as_reported'),json_extract(fields,'$.hospital_name_as_reported'),
        json_extract(fields,'$.subject_name'),json_extract(fields,'$.name_as_reported'),json_extract(fields,'$.name'),
        json_extract(fields,'$.establishment_name'),json_extract(fields,'$.applicant_as_filed'),
        json_extract(fields,'$.institution_as_reported'),json_extract(fields,'$.recipient_name_as_reported'),
        json_extract(fields,'$.recipient_name'),json_extract(fields,'$.borrower'),json_extract(fields,'$.property_name')) AS name,
      r.status='reported' AS reported,r.status='suppressed' AS suppressed,1 AS n,
      nullif(r.period_start,'') AS first,nullif(coalesce(r.period_end,r.period_start),'') AS last,r.track
    FROM commons_sources s CROSS JOIN commons_records r ON r.track=s.track AND r.source_id=s.source_id
    WHERE s.active=1${stored ? ` AND NOT ${source}` : ""} AND ${subjectFilter} AND (?1='' OR r.subject_type IN (SELECT value FROM json_each(?2)))
    UNION ALL
    SELECT g.id,o.county_fips,g.type,g.name,o.reported,o.suppressed,o.n,nullif(o.period_start,''),nullif(coalesce(o.period_end,o.period_start),''),''
    FROM observation_subjects o JOIN eligible_geographies g ON g.id=o.geo_id${stored ? `
    UNION ALL
    SELECT l.id,l.county,l.kind,l.name,l.reported,l.suppressed,l.total,l.first,l.last,l.track
    FROM commons_sources s CROSS JOIN organization_lines l ON l.track=s.track AND l.source_id=s.source_id
    WHERE s.active=1 AND ${source} AND (?1='' OR l.kind IN (SELECT value FROM json_each(?2)))
    UNION ALL
    SELECT g.id,l.county,g.type,g.name,l.reported,l.suppressed,l.total,l.first,l.last,''
    FROM datasets d CROSS JOIN organization_lines l ON l.track='' AND l.source_id=d.id CROSS JOIN geographies g ON g.id=l.id
    WHERE ${active} AND ${dataset} AND (?1='' OR g.type IN (SELECT value FROM json_each(?2)))` : ""}
  ), scoped AS (SELECT *, (?1='' OR track=?1) AS relevant FROM subjects)
  SELECT id,county,min(name) AS name,group_concat(DISTINCT kind) AS kind,
    sum(relevant * reported) AS reported,sum(relevant * suppressed) AS suppressed,sum(relevant * n) AS total,
    min(CASE WHEN relevant THEN first END) AS first,max(CASE WHEN relevant THEN last END) AS last
    FROM scoped GROUP BY id,county ORDER BY coalesce(min(name),id) COLLATE NOCASE,id,county`;
}

async function organizationData(db: CommonsDb, selected: string) {
  const types = await organizationKinds(db);
  const tracks = [...new Set(types.map(t => t.track))];
  const questions = [{ id: "reported", label: "Any reported record or value" },
    ...tracks.map(track => ({ id: track, label: recordTrackLabel(track) }))];
  const question = choose(questions, selected);
  const track = question.id === "reported" ? "" : question.id;
  const kinds = types.filter(t => t.track === track).map(t => t.kind);
  const args = [track, JSON.stringify(kinds)];
  let subjects: Subject[];
  try {
    subjects = await all<Subject>(db, subjectsSql(true), ...args);
  } catch (error) {
    if (!/no such (?:table: (?:main\.)?(?:stored_sources|organization_lines)|column: [sd]\.(?:revision|loaded|row_count))\b/i.test(String(error))) throw error;
    subjects = await all<Subject>(db, subjectsSql(false), ...args);
  }
  // Kinds arrive in reading order, which differs between stored and live rows.
  for (const s of subjects) s.kind = s.kind.split(",").sort().join(",");
  return { subjects, questions, question, track };
}

export async function organizationFrame(db: CommonsDb, s: Selection): Promise<Frame> {
  // Search, county, gaps, page, CSV scope and subject history all apply after
  // these compact aggregates, preserving the complete county denominators.
  const selected = s.question || "reported";
  const { subjects, questions, question, track } = await cachedProjection(
    db.projections, "organization", selected, () => commonsVersion(db, db.projections!.build),
    () => organizationData(db, selected), keptSeconds);
  const rows = subjects.map((r): Row => {
    const dates = [r.first, r.last !== r.first && r.last].filter(Boolean).join(" – ");
    const found = r.reported > 0;
    const result = found ? r.reported.toLocaleString("en-US") + " reported" : r.suppressed ? "Suppressed" : r.total ? "Unavailable" : "No record linked";
    return { id: r.id, county: r.county, context: r.kind.replaceAll(",", " · ").replaceAll("-", " ") + " · " + r.id,
      name: r.name || r.id.replaceAll("-", " "), result, found, missing: found ? [] : [question.label],
      evidence: [{ label: question.label, result, period: dates || "Period not stated", scope: r.kind }],
      next: found ? "Review the source dates, identifiers and reporting boundaries before linking to a site." :
        "Check applicability and seek a dated record for this exact subject. A missing link cannot establish inactivity." };
  });
  return { questions, question, rows,
    description: "Reported rows for a source subject and county. " + (track ?
      "This comparison includes subject types used by the selected sources. Verify individual eligibility." :
      "A record may describe a facility, a research institution or a legal filer."),
    limitation: "Each subject counts once per reported county. A filing can use a mailing address or omit its county. The full list includes those unassigned entries and addresses outside the nine counties. IDs can describe overlapping organizations." };
}

type Service = { id: string; dataset_id: string; name: string; county_fips: string; address: string; city: string; zip: string;
  category: string; date: string; found: number };

export async function serviceFrame(db: CommonsDb, s: Selection): Promise<Frame> {
  const questions = [{ id: "coordinates", label: "Mapped coordinates" }, { id: "address", label: "Street address" },
    { id: "dated", label: "Date on the record" }];
  const question = choose(questions, s.question);
  const sources = await all<Source & { row_count: number }>(db, "SELECT * FROM datasets WHERE kind='places' ORDER BY title,id");
  const services = s.list === "service-sites";
  if (s.list && !services && !sources.some(d => d.id === s.list)) throw new QueryError("Unknown place list.");
  const lists = sources.map(d => ({ id: d.id, label: siteTitles[d.id] ?? d.title }));
  const selected = sources.filter(d => services ? serviceSiteIds.has(d.id) : !s.list || d.id === s.list);
  const test = question.id === "coordinates" ? "p.lat IS NOT NULL AND p.lon IS NOT NULL"
    : question.id === "address" ? "trim(p.address)<>''" : "trim(p.date)<>''";
  // Validate the selected lists once. A datasets-first join can sort every place before
  // returning the first 12. The membership test lets places_name supply the page in order.
  // Leave the index choice open so a county gap page can use the optional partial index.
  const scope = `FROM places p WHERE p.dataset_id IN (
    SELECT d.id FROM json_each(?) wanted CROSS JOIN datasets d ON d.id=wanted.value WHERE d.kind='places')`;
  const args = [JSON.stringify(selected.map(d => d.id))];
  let where = scope;
  const filter = [...args];
  if (s.county) { where += " AND p.county_fips=?"; filter.push(s.county); }
  if (s.id) { where += " AND p.dataset_id||'/'||p.id=?"; filter.push(s.id); }
  if (s.q) {
    where += " AND instr(lower(p.name||' '||p.city||' '||p.address||' '||p.zip||' '||p.id||' '||p.category),?)>0";
    filter.push(s.q.toLowerCase());
  }
  if (s.show) where += ` AND ${s.show === "found" ? "" : "NOT "}(${test})`;
  // The county denominators ignore search and paging. Reuse them across
  // those requests and derive the unfiltered total from the same groups.
  const [cells, count, records] = await Promise.all([
    cachedProjection(db.projections, "place-list-counties", [s.list, question.id],
      async () => selected.map(d => [d.id, d.revision, d.loaded, d.row_count]), () =>
        all<Group & { dataset_id: string }>(db, `SELECT p.dataset_id,p.county_fips AS county,count(*) AS total,sum(${test}) AS found ${scope} GROUP BY p.dataset_id,p.county_fips`, ...args)),
    s.q || s.id || s.show ? all<{n: number}>(db, "SELECT count(*) AS n " + where, ...filter) : undefined,
    all<Service>(db, `SELECT p.dataset_id,p.id,p.name,p.county_fips,p.address,p.city,p.zip,p.category,p.date,(${test}) AS found
      ${where} ORDER BY p.dataset_id,p.name,p.id LIMIT ? OFFSET ?`, ...filter, pageSize, (s.page - 1) * pageSize),
  ]);
  const byCounty = new Map<string, Group>();
  const byList = new Map<string, { id: string; total: number; found: number }>();
  for (const cell of cells) {
    const group = byCounty.get(cell.county) ?? { county: cell.county, total: 0, found: 0 };
    group.total += cell.total;
    group.found += cell.found;
    byCounty.set(cell.county, group);
    if (s.county && cell.county !== s.county) continue;
    const list = byList.get(cell.dataset_id) ?? { id: cell.dataset_id, total: 0, found: 0 };
    list.total += cell.total;
    list.found += cell.found;
    byList.set(list.id, list);
  }
  const groups = [...byCounty.values()];
  const rows = records.map((r): Row => {
    const found = Boolean(r.found), result = found ? "Available" : "Missing";
    const filters = { op: "and", content: ["dataset_id", "id"].map(field =>
      ({ op: "=", content: { field, value: r[field as "dataset_id" | "id"] } })) };
    return { id: r.dataset_id + "/" + r.id, name: r.name, county: r.county_fips, found, result, missing: found ? [] : [question.label],
      context: [r.address, r.city, r.zip, r.category].filter(Boolean).join(" · "),
      href: "/api/data/v1/places?" + new URLSearchParams({ filters: JSON.stringify(filters) }),
      evidence: [{ label: lists.find(d => d.id === r.dataset_id)!.label, result, period: r.date || "Date not stated",
        source: r.dataset_id, href: commonsLink({ places: r.dataset_id, county: countyNames[r.county_fips] ?? "" }) }],
      next: found ? "Check the date and scope of the source list." : "Check whether the publisher supplies this field for this kind of record." };
  });
  return { questions, question, lists, rows, sources: selected, listCounts: [...byList.values()],
    paged: { groups, count: count?.[0]?.n ?? groups.reduce((n, g) => n + (!s.county || s.county === g.county ? g.total : 0), 0) },
    description: services || serviceSiteIds.has(s.list)
      ? "Each entry on a service list counts once. A location can appear on more than one list."
      : !s.list ? "All place records include service sites, water samples, waterways and properties. These lists collect different fields."
      : "Each entry on this publisher’s list counts once.",
    limitation: question.id === "dated" ? "Only dates on individual records count. A list may have a release date even when its entries have none."
      : "A blank field can reflect what the publisher collects. A listing alone cannot establish current service availability." };
}
