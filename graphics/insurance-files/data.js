import { properName, COUNTIES } from "../shared/page.js";
import { find, show, short, rollup, former, entity } from "../shared/names.js";

export const LINES = { medicare_advantage: "Medicare Advantage", commercial: "Commercial", medicaid: "Medicaid" };
/** The brand an insurer sells under differs by kind of coverage; the rest have one name. */
const BRAND = { centene: { medicare_advantage: "wellcare", commercial: "ambetter", medicaid: "centene" }, "amerihealth-caritas": { medicare_advantage: "keystone-first", commercial: "amerihealth-caritas", medicaid: "keystone-first" } };
export const UNCLEAR = "unclear";
const named = (p, line) => { const id = BRAND[p]?.[line] ?? p; return entity(id) ? id : find(p) ?? find(`${p} health plan`); };
export const insurerShort = (p, line) => (p === UNCLEAR ? "Unclear, not counted" : named(p, line) ? short(named(p, line)) : properName(p.replaceAll("-", " ").toUpperCase()));
export const insurerName = (p, line) => (p === UNCLEAR ? "Insurer or coverage unclear" : named(p, line) ? show(named(p, line)) + (p === "centene" && line !== "medicaid" ? ", a Centene plan" : "") : insurerShort(p, line));
/** Capitals are lowered; nothing else in a filed name is changed. */
const KEEP = /\b(Hmo|Ppo|Dsnp|Pa|Nj|Upmc|Ibc|Chc|Chip|Aca|Pebtf|Bc)\b/g;
export const filedName = (t) => properName(t).replace(KEEP, (w) => (t === t.toUpperCase() ? w.toUpperCase() : w));

/** The map files a name that states no coverage under commercial. Cigna HealthSpring, Clover and Devoted sell only Medicare Advantage, so their names count there. A name whose kind of plan the Commons marks unknown (Gateway, UnitedHealthcare Community) is unclear, as are Wholecare, one insurer's Medicare and Medicaid plans, and Blue Cross 65. PGM is Penn's program for patients from abroad: an embassy, not UnitedHealthcare. */
const MA = "medicare_advantage", ONLY_MA = /health ?spring|^clover|^devoted/i, NEITHER = /wholecare|blue cross 65/i;
const placed = (line, payer, name, type) => (line !== "commercial" ? [line, payer] : /^PGM\b/.test(name) ? [null] : ONLY_MA.test(name) ? [MA, payer] : type === "unknown" || NEITHER.test(name) ? [line, null] : [line, payer]);

const SYSTEM = { "jefferson-health": "Jefferson", "penn-medicine": "Penn", "temple-health": "Temple", "main-line-health": "Main Line", "trinity-health-mid-atlantic": "Trinity", "tower-health": "Tower", "capital-health": "Capital", "virtua-health": "Virtua" };
/** Five open hospitals have no Medicare number. They go by their site ID, so that they do not fall together into one. */
export function build(filed, sites, files) {
  const hospitals = sites.map((x) => ({ ...x, ccn: x.ccn ?? x.id, medicare: x.ccn }));
  const H = new Map(), byHospital = new Map(), fileOf = new Map(files.map((f) => [f.id, f]));
  for (const f of files) { if (!byHospital.has(f.ccn)) byHospital.set(f.ccn, []); byHospital.get(f.ccn).push(f); }
  const names = new Map(); // hospital -> line -> insurer -> rows
  const known = new Set(hospitals.map((x) => x.ccn)), rows = [];
  for (const raw of filed) {
    if (!known.has(raw.ccn) || /^Aggregate/.test(raw.name)) continue; if (!raw.line) continue; const [line, payer] = placed(raw.line, raw.payer, `${raw.name} ${raw.plan}`, raw.type), r = { ...raw, line, payer, inferred: raw.line !== line }; if (!line) continue; const p = r.payer ?? UNCLEAR, row = { ...r, p, files: JSON.parse(r.files), id: `${r.ccn}|${r.line}|${r.name}|${r.plan}|${r.type}` }; rows.push(row);
    const at = `${r.ccn}|${r.line}|${p}`; if (!names.has(at)) names.set(at, []); names.get(at).push(row);
  }
  for (const v of names.values()) v.sort((a, b) => b.drugs - a.drugs || a.name.length - b.name.length);
  const reads = new Set(rows.map((r) => r.ccn));
  for (const x of hospitals) {
    const id = find(x.id), fs = byHospital.get(x.ccn) ?? [], dates = fs.map((f) => f.updated).filter(Boolean).sort(), sys = id ? rollup(id, "ownership") : "", e = id && entity(id);
    H.set(x.ccn, { ...x, key: x.ccn, name: id ? show(id) : properName(x.name), short: id ? short(id) : properName(x.name), former: id ? former(id).map((f) => f.name) : [], system: sys, systemName: sys && sys !== id && entity(sys) ? show(sys) : "", group: SYSTEM[sys] ?? "", place: COUNTIES[x.county], fs, first: dates[0] ?? null, last: dates.at(-1) ?? null, undated: fs.length - dates.length, reads: reads.has(x.ccn), kind: e?.kind,
      why: reads.has(x.ccn) ? "" : !fs.length ? "no price file on record" : x.priced ? "insurers not named in the data" : x.closed === fs.length ? "file cannot be reused here" : "no drug rates by insurer" });
  }
  const at = (ccn, line, p) => names.get(`${ccn}|${line}|${p}`);
  const insurers = (line) => [...new Set(rows.filter((r) => r.line === line && r.p !== UNCLEAR).map((r) => r.p))];
  return { H, rows, at, insurers, fileOf, has: (ccn, line, p) => names.has(`${ccn}|${line}|${p}`), drugs: (ccn, line, p) => Math.max(0, ...(at(ccn, line, p) ?? []).map((r) => r.drugs)), named: (ccn, line) => insurers(line).filter((p) => names.has(`${ccn}|${line}|${p}`)) };
}
