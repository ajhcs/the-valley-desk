import type { CommonsDb } from "./commons";
import { all, commonsLink } from "./coverage-model";
import filings from "../../scripts/regional-data/irs-990/filings.json" with { type: "json" };

type Link = { subject: string; source?: string; track?: string | null; scope: string };
type History = {
  id: string; subject: string; scope: string; title: string; publisher: string; loaded: string; revision: string;
  first: string | null; last: string | null; periods: number; reported: number; suppressed: number; total: number;
  source_url: string; notice: string | null; track: string | null;
};

/** A dated inventory describes the publisher subject, never an inferred time range of site membership.
 * For a site, only allow exact pairs surviving the public matrix. For a direct subject, use its own ID. */
export async function history(db: CommonsDb, links: Link[], county?: string) {
  if (!links.length) return [];
  const inputs = JSON.stringify(links.map(link => {
    if (link.source !== "regional:irs-990-hospital-filings" || !link.subject.startsWith("irs-return:")) return link;
    const object = link.subject.slice("irs-return:".length);
    const filing = filings.find(f => f.object_id === object);
    // Retain the return key as well as the EIN. A campus link to one return
    // cannot extend to all other filings of the same organization.
    return { ...link, geo: filing ? "filing-organization:" + filing.ein : null, object };
  }));
  const keys = `WITH targets AS (SELECT DISTINCT json_extract(value,'$.subject') AS subject,
    json_extract(value,'$.source') AS source,json_extract(value,'$.scope') AS scope,json_extract(value,'$.track') AS track,
    json_extract(value,'$.geo') AS geo,json_extract(value,'$.object') AS object FROM json_each(?1))`;
  // Group filings by organization. Separate direct links to the same organization so the
  // join can seek each exact (source, object) pair. Direct links match the NULL key only.
  const places = `,places AS (SELECT DISTINCT source,coalesce(geo,subject) AS geo,object IS NOT NULL AS keyed
    FROM targets WHERE track IS NULL)`;
  const live = () => all<History>(db, `${keys}${places}
      SELECT d.id,t.subject,t.scope,d.title,d.publisher,d.loaded,d.revision,
        min(substr(nullif(o.period,''),1,10)) AS first,max(substr(nullif(o.period,''),-10)) AS last,
        count(DISTINCT nullif(o.period,'')) AS periods,sum(o.suppressed=0 AND o.value IS NOT NULL) AS reported,
        sum(o.suppressed<>0) AS suppressed,count(*) AS total,d.source_url,d.notice,NULL AS track
      FROM places p CROSS JOIN datasets d ON p.source IS NULL OR p.source=d.id
      CROSS JOIN measures m ON m.dataset_id=d.id AND instr(m.geo_types,'"'||substr(p.geo,1,instr(p.geo,':')-1)||'"')>0
      CROSS JOIN observations o ON o.measure_id=m.id AND o.geo_id=p.geo
      CROSS JOIN targets t ON t.track IS NULL AND t.source IS p.source AND coalesce(t.geo,t.subject)=p.geo
        AND t.object IS CASE WHEN p.keyed THEN o.other END
      WHERE (?2='*' OR o.county_fips=?2) AND substr(d.id,10) NOT IN (SELECT source_id FROM commons_sources WHERE active=0)
      GROUP BY t.subject,t.scope,d.id ORDER BY first DESC,d.id,t.subject`, inputs, county ?? "*");
  const [records, measures] = await Promise.all([
    all<History>(db, `${keys}
      SELECT r.source_id AS id,t.subject,t.scope,s.title,s.publisher,s.loaded,s.revision,
        min(nullif(r.period_start,'')) AS first,max(coalesce(nullif(r.period_end,''),nullif(r.period_start,''))) AS last,
        count(DISTINCT nullif(r.period_start,'')||'/'||coalesce(r.period_end,'')) AS periods,
        sum(r.status='reported') AS reported,sum(r.status='suppressed') AS suppressed,count(*) AS total,
        s.url AS source_url,s.attribution AS notice,s.track
      FROM targets t CROSS JOIN commons_records r ON r.subject_id=t.subject
        AND (t.source IS NULL OR (r.source_id=t.source AND r.track=t.track))
      JOIN commons_sources s ON s.source_id=r.source_id AND s.track=r.track AND s.active=1
      WHERE (?2='*' OR coalesce(r.county_fips,'')=?2)
      GROUP BY t.subject,t.scope,r.track,r.source_id ORDER BY first DESC,id,t.subject`, inputs, county ?? "*"),
    observationHistory(db, links, county, live),
  ]);
  return [...measures, ...records].map(row => {
    const filing = row.id === "regional:irs-990-hospital-filings" && row.subject.startsWith("irs-return:");
    const href = row.track ? commonsLink({ view: "records", track: row.track, source_id: row.id,
      subject_id: row.subject, ...(county ? { county_fips: county } : {}) }) :
      "/api/data/v1/observations?" + new URLSearchParams({ filters: JSON.stringify({ op: "and", content: [
        { op: "=", content: { field: "dataset_id", value: row.id } },
        { op: "=", content: { field: filing ? "other" : "geo_id", value: filing ? row.subject.slice(11) : row.subject } },
        ...(row.scope === "organization" && county !== undefined && county !== "*" ? [
          { op: county ? "=" : "is", content: { field: "county", value: county || "missing" } },
        ] : []),
      ] }), size: "1000" });
    return { ...row, href };
  });
}

/** Only direct, county-qualified places are summarized. A missing marker means
 * the source changed. A null dataset with a marker is an empty or hidden result.
 * Check that distinction and the live source status in a single statement. */
async function observationHistory(db: CommonsDb, links: Link[], county: string | undefined, live: () => Promise<History[]>) {
  const [link] = links;
  if (!link || links.length !== 1 || link.track != null || link.source != null || !county || county === "*" ||
      !["tract", "municipality", "county"].includes(link.scope) || !link.subject.startsWith(link.scope + ":")) return live();
  try {
    const result = await all<History | { id: null }>(db, `SELECT d.id,?1 AS subject,?2 AS scope,d.title,d.publisher,d.loaded,d.revision,
 h.first,h.last,h.periods,h.reported,h.suppressed,h.total,d.source_url,d.notice,NULL AS track
FROM geo_history_ready ok LEFT JOIN geo_history h ON h.geo=?1 AND h.county=?3
LEFT JOIN datasets d ON d.id=h.dataset AND substr(d.id,10) NOT IN (SELECT source_id FROM commons_sources WHERE active=0)
WHERE ok.id=1 ORDER BY first DESC,d.id,subject`, link.subject, link.scope, county);
    if (result.length) return result.filter((row): row is History => row.id !== null);
  } catch (error) {
    if (!/no such table: (?:main\.)?geo_history(?:_ready)?\b/i.test(String(error))) throw error;
  }
  return live();
}
