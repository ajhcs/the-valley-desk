import type { CommonsDb } from "./commons";

type Filing = {
  id: string;
  sha256: string;
  reportedCodes: string[];
  name: string;
  publisher: string;
  updated: string | null;
};

type Posting = {
  file_id: string;
  sha256: string;
  raw: string;
  publisher: string;
  reported_name: string | null;
  locations: string | null;
  updated: string | null;
};

/** Expand one code's postings. Links require the exact active indexed price file
 * revision because a newer filing may remove or reclassify the reported code. */
export async function codeFilings(db: CommonsDb, system: string, code: string): Promise<Filing[]> {
  let found: Posting[];
  try {
    found = (await db.prepare(`SELECT f.id file_id,f.sha256,json_extract(j.value,'$[1]') raw,s.publisher,
       json_extract(r.fields,'$.hospital_name_as_reported') reported_name,
       CASE WHEN json_type(r.fields,'$.locations')='array' THEN json_extract(r.fields,'$.locations') END locations,
       json_extract(r.fields,'$.last_updated_on') updated
      FROM code_price_link_release l
      CROSS JOIN code_price_link_builds b ON b.generation=l.generation AND b.revision=l.revision AND b.sealed=1
      CROSS JOIN code_price_postings p ON p.generation=l.generation
      CROSS JOIN json_each(p.postings) j
      CROSS JOIN code_price_files f ON f.generation=p.generation AND f.id=json_extract(j.value,'$[0]')
      CROSS JOIN commons_records r ON r.id=f.record_id AND r.source_id=f.source_id AND r.track='hospital-prices'
      CROSS JOIN commons_sources s ON s.track=r.track AND s.source_id=r.source_id
      WHERE l.id=1 AND p.key=? AND s.active=1 AND r.status='reported' AND r.record_type='hospital-price-file'
        AND json_extract(r.fields,'$.full_price_status')='indexed' AND json_extract(r.fields,'$.sha256')=f.sha256
      ORDER BY f.id,raw`).bind(`${system}:${code}`).all<Posting>()).results;
  } catch (error) {
    if (error instanceof Error && /no such table: (?:main\.)?(?:code_price_(?:link_release|link_builds|postings|files)|commons_(?:records|sources))\b/i.test(error.message)) return [];
    throw error;
  }
  const grouped = new Map<string, Filing>();
  for (const posting of found) {
    if (!/^[a-f0-9]{16}$/.test(posting.file_id) || !/^[a-f0-9]{64}$/.test(posting.sha256)
      || !posting.raw || posting.raw.length > 500 || /[\u0000-\u001F\u007F]/.test(posting.raw)) continue;
    const filing = grouped.get(posting.file_id);
    if (filing) {
      if (!filing.reportedCodes.includes(posting.raw)) filing.reportedCodes.push(posting.raw);
      continue;
    }
    const locations = posting.locations ? JSON.parse(posting.locations) as unknown : [];
    // As on the price-file index, label a filing by all the locations it covers.
    // A single publisher can issue several files under the same corporate name.
    const sites = Array.isArray(locations) ? locations.flatMap(item =>
      typeof item?.location === "string" && item.location.trim() ? [item.location.trim()] : []) : [];
    grouped.set(posting.file_id, { id: posting.file_id, sha256: posting.sha256, reportedCodes: [posting.raw],
      name: [...new Set(sites)].join(" / ") || posting.reported_name || posting.publisher,
      publisher: posting.publisher, updated: posting.updated });
  }
  return [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name, "en") || a.id.localeCompare(b.id));
}
