import { CONDITIONS, CANCER } from "./conditions.js";

const fullDate = d => /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().startsWith(d);
const anniversary = (d, years) => {
  const year = Number(d.slice(0, 4)) - years;
  const day = year + d.slice(4);
  return fullDate(day) ? day : year + "-02-28";
};

export function recruiting(studies, years, county) {
  return studies.flatMap(r => {
    if (!fullDate(r.checked) || !fullDate(r.first_posted) || r.first_posted > anniversary(r.checked, years)) return [];
    const sites = r.sites.filter(s => !county || s.county === county);
    if (!sites.length) return [];
    const local = sites.some(s => s.status === "RECRUITING") ? "yes"
      : sites.some(s => !s.status || s.status === "UNKNOWN") ? "unknown" : "no";
    const known = fullDate(r.last_updated) && r.last_updated <= r.checked && r.last_updated >= r.first_posted;
    return [{ ...r, sites, local, stale: known ? r.last_updated < anniversary(r.checked, 1) : null,
      age: Date.parse(r.checked) - Date.parse(r.first_posted), gap: known ? Date.parse(r.checked) - Date.parse(r.last_updated) : null }];
  }).sort((a,b) => b.age - a.age || a.id.localeCompare(b.id));
}

// Two early-ending comparison families. The conditions view uses a narrower
// rule for breast cancer, so the two views must never share a membership list.
function earlyGroups(term) {
  const t = " " + term.toLowerCase().replace(/['’`]s?\b/g, "").replace(/\+/g, " positive ").split(/[^a-z0-9]+/).filter(Boolean).join(" ") + " ";
  const breast = (/ breast | mammary /.test(t) && /cancer|carcino|neoplas|tumou?r|malignan|sarcoma|lymphoma|melanoma/.test(t)
    && !/benign|screening decision| implant /.test(t)) ||
    / tnbc | ductal carcinoma in situ | dcis | invasive (ductal|lobular) carcinoma | her2 (positive|negative) (metastatic )?(carcinoma|cancer) /.test(t);
  return [/ myeloma /.test(t), breast];
}
const outcomes = new Map([
  ["TERMINATED","ended"],["COMPLETED","complete"],["WITHDRAWN","withdrawn"],["NOT_YET_RECRUITING","pending"],
  ...["RECRUITING","ACTIVE_NOT_RECRUITING","ENROLLING_BY_INVITATION","SUSPENDED"].map(k => [k,"ongoing"]),
]);

export function cohorts({ dictionary, studies }) {
  const early = ["Multiple myeloma", "Breast cancer"].map(name => ({ name, ended: [], ongoing: [], complete: [], withdrawn: [], pending: [], unknown: [] }));
  const groups = CONDITIONS.map(rule => ({ ...rule, records: [] }));
  const mapping = dictionary.map(term => {
    const lower = term.toLowerCase(), includes = word => lower.includes(word);
    return { early: earlyGroups(term), groups: groups.filter(g => g.has.some(includes) && !g.not?.some(includes) && (!g.cancer || CANCER.some(includes))) };
  });
  let oldest = "", latest = "", undated = 0, unchecked = 0, earlyTotal = 0;
  const dated = [];
  for (const [id, posted, checked, terms, status] of studies) {
    if (fullDate(checked)) {
      if (!oldest || checked < oldest) oldest = checked;
      if (checked > latest) latest = checked;
    } else unchecked++;
    if (!fullDate(posted)) { undated++; continue; }
    const row = { id, posted, checked, status, terms: terms.map(i => dictionary[i]), year: Number(posted.slice(0,4)) };
    dated.push(row);
    for (const g of new Set(terms.flatMap(i => mapping[i].groups))) g.records.push(row);
    if (status === null) continue;
    earlyTotal++;
    early.forEach((g, index) => {
      if (terms.some(i => mapping[i].early[index])) g[outcomes.get(status) ?? "unknown"].push(row);
    });
  }
  return { groups, early, dated, earlyTotal, oldest, latest, undated, unchecked };
}

export function rates(early, finished) {
  const hold = finished && early.some(group => group.ongoing.length);
  return early.map(g => {
    const n = g.ended.length + g.complete.length + (finished ? 0 : g.ongoing.length);
    return { ...g, n, rate: !hold && n ? 100 * g.ended.length / n : null };
  });
}
