/**
 * D135: a regional drug price needs at least three publishers. Below that the count stays and every figure drawn from
 * the publishers' amounts (median, lowest, highest) goes, in the pages, the JSON and the lists alike.
 * The staging script (ops/code_meanings_d1.py) applies the same rule; this one also covers a generation staged before it.
 */
type Json = Record<string, unknown>;

export const minimumPublishers = 3;

const isObject = (v: unknown): v is Json => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const figures = ["median_ratio", "min_ratio", "max_ratio"] as const;

/** drug.regional: each kind is { publishers, median_ratio, min_ratio, max_ratio }. */
export function limitRegional(regional: unknown): unknown {
  if (!isObject(regional)) return regional;
  return Object.fromEntries(Object.entries(regional).map(([kind, value]) => {
    if (!isObject(value) || typeof value.publishers !== "number" || value.publishers >= minimumPublishers) return [kind, value];
    const rest = { ...value };
    for (const f of figures) delete rest[f];
    return [kind, rest];
  }));
}

const prefixes = ["neg", "commercial", "medicare", "medicaid", "cash", "gross"];

/** The overview row as stored (columns and rows) or as served (one object per drug). */
export function limitOverview(body: Json): Json {
  const f = isObject(body.figures) ? body.figures : undefined;
  let negotiated: number[] = [], below: string[] = [], withNegotiated = 0, hidden = 0;
  let drugs = body.drugs;
  const cut = (get: (name: string) => unknown, set: (name: string, v: null) => void) => {
    for (const p of prefixes) {
      const n = get(p + "_publishers");
      if (typeof n === "number" && n < minimumPublishers) for (const k of ["median", "min", "max"]) {
        const had = get(`${p}_${k}`);
        if (had !== undefined && had !== null) { set(`${p}_${k}`, null); hidden++; }
      }
    }
  };
  if (isObject(drugs) && Array.isArray(drugs.columns) && Array.isArray(drugs.rows)) {
    const columns = drugs.columns.map(String), at = (n: string) => columns.indexOf(n);
    const rows = (drugs.rows as unknown[][]).map((row) => {
      const copy = [...row];
      cut((n) => copy[at(n)], (n) => { if (at(n) >= 0) copy[at(n)] = null; });
      return copy;
    });
    for (const row of rows) {
      const m = Number(row[at("neg_median")]);
      if (row[at("neg_median")] !== null && row[at("neg_median")] !== undefined && Number.isFinite(m)) {
        withNegotiated++; negotiated.push(m);
        if (m < 1) below.push(String(row[at("code")]));
      }
    }
    drugs = { ...drugs, rows };
  } else if (Array.isArray(drugs)) {
    drugs = drugs.map((d) => {
      if (!isObject(d)) return d;
      const copy: Json = { ...d };
      cut((n) => copy[n], (n) => { delete copy[n]; });
      return copy;
    });
    for (const d of drugs as Json[]) {
      const m = Number(d.neg_median);
      if (d.neg_median != null && Number.isFinite(m)) { withNegotiated++; negotiated.push(m); if (m < 1) below.push(String(d.code)); }
    }
  }
  const middle = (v: number[]) => { const s = [...v].sort((p, q) => p - q), h = s.length >> 1; return s.length % 2 ? s[h]! : (s[h - 1]! + s[h]!) / 2; };
  const publishable = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= minimumPublishers;
  const counties = isObject(body.by_county) ? Object.fromEntries(Object.entries(body.by_county).map(([fips, county]) => {
    if (!isObject(county) || !isObject(county.negotiated)) return [fips, county];
    return [fips, { ...county, negotiated: Object.fromEntries(Object.entries(county.negotiated).map(([drug, v]) => {
      if (Array.isArray(v)) return [drug, !publishable(v[1]) ? [null, v[1]] : v];
      if (isObject(v) && !publishable(v.publishers)) return [drug, { ...v, median: null }];
      return [drug, v];
    })) }];
  })) : body.by_county;
  // The staging script already recomputes the band figures; only a page that had something to hide recomputes them here.
  return { ...body, drugs, by_county: counties,
    ...(f && hidden ? { figures: { ...f, drugs_with_negotiated: withNegotiated, negotiated_below_1: below,
      negotiated_median_drug: negotiated.length ? middle(negotiated).toFixed(4) : null, minimum_publishers: minimumPublishers } } : {}) };
}
