import { q } from "../shared/page.js";
import { find, show, short, former } from "../shared/names.js";

export const OPEN = "2016-12-31", DAY = 864e5;
export const num = (d) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY), iso = (n) => new Date(n * DAY).toISOString().slice(0, 10);
export const day = (d, month = "short") => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month, day: "numeric" });
/* The day of the register’s export, read from its registrations. */
export let ASOF = "", T1 = 0;
export const T0 = num(OPEN);

/* A company is read from the two names the register prints for a pharmacy: the license holder, and the trade name on the second line. */
export const COMPANIES = [["cvs", "CVS"], ["walgreens", "Walgreens"], ["riteaid", "Rite Aid"], ["walmart", "Walmart"], ["caremark", "Caremark"], ["optum", "Optum"], ["accredo", "Accredo"], ["other", "Other names"]];
export const company = Object.fromEntries(COMPANIES);
const under = (raw, line) => { const t = `${raw} ${line ?? ""}`; return /RITE AID/i.test(t) ? "riteaid" : /CAREMARK/i.test(raw) ? "caremark" : /WALGREEN/i.test(t) ? "walgreens" : /\bCVS\b/i.test(t) ? "cvs" : /WAL-?MART/i.test(t) ? "walmart" : /OPTUM/i.test(t) ? "optum" : /ACCREDO/i.test(t) ? "accredo" : "other"; };

const KEEP = { cvs: "CVS", esi: "ESI", hr: "HR", ii: "II", rx: "Rx", optumrx: "OptumRx", infucare: "InfuCare", carelonrx: "CarelonRx", or: "or", of: "of", the: "the", and: "and", at: "at", bioscrip: "BioScrip", bioplus: "BioPlus", centerwell: "CenterWell", performspecialty: "PerformSpecialty", mah: "MAH", "d/b/a": "d/b/a", phcy: "Pharmacy", pharmac: "Pharmacy", pharma: "Pharmacy", pha: "Pharmacy", therapeut: "Therapeutics", llc: "LLC" };
const words = (t) => t.toLowerCase().replace(/[^\s/-]+/g, (w) => KEEP[w] ?? w.charAt(0).toUpperCase() + w.slice(1)).replace(/^\w/, (c) => c.toUpperCase());
const TRADE = /^(?:dba:?|d\/b\/a|also known as)\s+/i, PLACE = /^(suite|ste|unit)\b|\bbldg$|shopping center|plaza$/i;
function name(raw, line, co) {
  const o = (line ?? "").replace(TRADE, ""), n = o.match(/#\s*0*(\d+)$/)?.[1], no = n ? ` #${n}` : "";
  if (co === "riteaid") return `Rite Aid${no}`;
  if (co === "walmart") return words(raw).replace(/^Wal-?mart/i, "Walmart");
  if (co === "cvs" && /^cvs\/?\s?pharmacy/i.test(o)) return `CVS Pharmacy${no}`;
  if (co === "walgreens") { const w = o.match(/^walgreens( specialty| mail service| central fill)/i); if (w) return `Walgreens${words(w[1].trim()).replace(/^/, " ")}${no}`; if (/^WALGREEN EASTERN|HAPPY HARRY/i.test(raw)) return `Walgreens${no}`; }
  if (co === "cvs" && /CVS PHARMACY/i.test(raw)) return `CVS Pharmacy${no}`;
  if (/^KENNEDY UNIVERSITY HOSP/i.test(raw)) return "Jefferson Stratford Hospital pharmacy";
  if (TRADE.test(line ?? "")) return words(o);
  return words(raw.replace(/\s*#\d+$/, "").replace(/,?\s+(L\.?L\.?C\.?|INC\.?|CO\.?|LL|L)(?=\s+PHARMACY$|$)/gi, "").replace(/,$/, ""));
}
const town = (t) => (t ?? "").replace(/\s*\(\w+\)$/, "").toLowerCase().replace(/\btwp\b/, "township").replace(/(^|[\s-])\w/g, (c) => c.toUpperCase()).replace(" Of ", " of ");
const street = (t) => t.toLowerCase().replace(/(^|[\s#-])[a-z]/g, (c) => c.toUpperCase()).replace(/\b(Ne|Nw|Se|Sw|Us)\b/g, (c) => c.toUpperCase());

/** Unbroken stretches with a contract in force, in days: [first day, end day]. The end day is the first day without one. Infinity: still in force. */
const stretches = (l) => { const out = []; for (const r of [...l].sort((a, b) => (a.b < b.b ? -1 : 1))) { const a = num(r.b), z = r.u === "active" ? Infinity : num(r.x), last = out.at(-1); if (last && a <= last[1]) last[1] = Math.max(last[1], z); else out.push([a, z]); } return out; };
const order = Object.fromEntries(COMPANIES.map(([id], i) => [id, i]));

export async function load() {
  const [rows, shops, places, source, closed] = await Promise.all([q("contracts"), q("pharmacies"), q("hospitals"), q("source"), q("closed")]), shut = new Map(closed.map((r) => [r.k, num(r.d)])); ASOF = source[0].as_of; T1 = num(ASOF);
  const P = new Map(shops.map((r) => { const co = under(r.p, r.o); return [r.k, { k: r.k, raw: r.p, trade: r.o && !PLACE.test(r.o) ? r.o : "", co, name: name(r.p, r.o, co), street: [r.s, PLACE.test(r.o ?? "") ? r.o : ""].filter(Boolean).map(street).join(", "), town: `${town(r.c)}, ${r.st}`, zip: r.z, owner: r.owner ? `${r.owner.replace(/^Sycamore Partners \(.*\)$/, "Sycamore Partners, through Walgreens Boots Alliance").replace(/ \(New Rite Aid, LLC\)$/, "")}${r.until ? `, until ${day(r.until)}` : ""}` : null, shut: shut.get(r.k) ?? 0 }]; }));
  const by = new Map(); const put = (e, r) => { if (!by.has(e)) by.set(e, new Map()); const m = by.get(e); if (!m.has(r.k)) m.set(r.k, []); m.get(r.k).push(r); };
  for (const r of rows) { put(r.e, r); put(r.e.startsWith("facility:") ? "hospitals" : "clinics", r); }
  const build = (id, o) => {
    const lines = [...(by.get(id) ?? [])].map(([k, all]) => ({ id: `${id}~${k}`, holder: id, p: P.get(k), all, runs: stretches(all) })).filter((l) => l.runs.at(-1)[1] > T0);
    // in force first, by first day; then those that ended, the latest first. The order does not depend on the dates chosen, so a line keeps its place.
    const end = (l) => l.runs.at(-1)[1], seen = (l) => Math.max(l.runs[0][0], T0);
    lines.sort((a, b) => order[a.p.co] - order[b.p.co] || (end(a) === end(b) ? 0 : end(b) - end(a)) || seen(a) - seen(b) || a.runs.length - b.runs.length || a.p.name.localeCompare(b.p.name, "en", { numeric: true }) || (a.p.k < b.p.k ? -1 : 1));
    const rows = Object.fromEntries(COMPANIES.map(([c]) => [c, lines.filter((l) => l.p.co === c)])); return { ...o, id, lines, rows };
  };
  const H = new Map([["hospitals", build("hospitals", { name: "All hospitals", short: "All hospitals", county: "nine counties", former: [], group: true })], ["clinics", build("clinics", { name: "Health centers and clinics", short: "Health centers", county: "nine counties", former: [], group: true })]]);
  for (const r of places) {
    const n = find(r.id); if (!n) throw new Error(`No name for ${r.id}`);
    const reg = []; for (const [a, z] of JSON.parse(r.reg ?? "[]").map(([a, z]) => [num(a), z ? num(z) : Infinity]).sort((x, y) => x[0] - y[0])) { const last = reg.at(-1); if (z <= a) continue; if (last && a <= last[1]) last[1] = Math.max(last[1], z); else reg.push([a, z]); }
    const o = build(r.id, { name: show(n), short: short(n), county: r.county, former: former(n).map((x) => x.name), reg }); if (o.lines.length || r.st === "participating") H.set(r.id, o);
  }
  return { P, H, source };
}
export const inForce = (l, d) => l.runs.some(([a, z]) => a <= d && z > d);
/** Where a pharmacy stands against two dates. */
export function stand(l, f, t) { const a = inForce(l, f), b = inForce(l, t); return a && b ? "kept" : a ? "ended" : b ? "began" : l.runs.some(([x, z]) => x > f && z <= t) ? "between" : l.runs.some(([, z]) => z <= f) ? "before" : "after"; }
