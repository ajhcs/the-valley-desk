import { q, COUNTIES } from "../shared/page.js";
import { find, show, short, former, entity } from "../shared/names.js";

/* The day of the register’s export, read from its registrations. */
export let ASOF = "";
export const DAY = 864e5;
export const num = (d) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY), iso = (n) => new Date(n * DAY).toISOString().slice(0, 10);
export const day = (d, month = "short") => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month, day: "numeric" });

/* The register names the license holder, in capitals, some cut short. The trade name and store number, where given, stand in the second line of the address. */
const KEEP = { cvs: "CVS", esi: "ESI", hr: "HR", dm: "DM", mah: "MAH", ii: "II", rxd: "RXD", rx: "Rx", optumrx: "OptumRx", rxcare: "RxCare", infucare: "InfuCare", carelonrx: "CarelonRx", or: "or", of: "of", the: "the", and: "and", at: "at", bioscrip: "BioScrip", bioplus: "BioPlus", centerwell: "CenterWell", performspecialty: "PerformSpecialty", oncomed: "OncoMed", "d/b/a": "d/b/a", jeffex: "JeffEx", livewell: "LiveWell", homestar: "HomeStar", medilink: "MediLink", phcy: "Pharmacy", pharmac: "Pharmacy", pharma: "Pharmacy", pha: "Pharmacy", therapeut: "Therapeutics" };
const words = (t) => t.toLowerCase().replace(/[^\s/-]+/g, (w) => KEEP[w] ?? w.charAt(0).toUpperCase() + w.slice(1)).replace(/^\w/, (c) => c.toUpperCase());
const PLACE = /^(suite|ste|unit)\b|\bbldg$|shopping center|plaza$/i, TRADE = /^(?:dba:?|d\/b\/a|also known as)\s+/i;
export function trade(raw, lines) {
  for (const line of lines) {
    const o = (line ?? "").replace(TRADE, ""), n = o.match(/#\s*0*(\d+)$/)?.[1], no = n ? ` #${n}` : "";
    if (/^cvs\/?\s?pharmacy\s*#/i.test(o)) return `CVS Pharmacy${no}`; const w = o.match(/^walgreens( specialty pharmacy| mail service| central fill)?( pharmacy)?\s*(#|$)/i); if (w) return `Walgreens${w[1] ? words(w[1].trim()).replace(/^/, " ") : ""}${no}`;
    if (TRADE.test(line ?? "") && !/carelonrx|cvs\/caremark/i.test(o)) return words(o).replace(/ of ([a-z]{2})$/i, (_, s) => ` of ${s.toUpperCase()}`).replace(/^Onco ?360$/i, "Onco360").replace("Medscripts", "MedScripts");
  }
  return store(raw);
}
export function store(raw) {
  if (/^KENNEDY UNIVERSITY HOSP/i.test(raw)) return "Jefferson Stratford Hospital pharmacy";
  if (/CVS PHARMACY|^HOLIDAY CVS/i.test(raw)) return "CVS Pharmacy";
  if (/^WALGREEN EASTERN/i.test(raw)) return "Walgreens";
  if (/redeemer health infusion/i.test(raw)) return "Redeemer Health Infusion Therapy";
  return words(raw.replace(/WALGREENS\.COM/i, "Walgreens.com").replace(/\s*#\d+$/, "").replace(/,?\s+(L\.?L\.?C\.?|INC\.?|CO\.?|LL|L)(?=\s+PHARMACY$|$)/gi, "").replace(/,?\s+(CO\.?)$/i, "").replace(/,$/, ""));
}
export const town = (t) => t.toLowerCase().replace(/\btwp\b/, "township").replace(/(^|[\s-])\w/g, (c) => c.toUpperCase()).replace(" Of ", " of ");
const street = (t) => t.toLowerCase().replace(/(^|[\s#-])[a-z]/g, (c) => c.toUpperCase()).replace(/\b(Ne|Nw|Se|Sw|Us)\b/g, (c) => c.toUpperCase());

/** The names of a hospital in the register, also of one that has left the program. */
export const named = (id) => { const n = find(id); return n ? { name: show(n), short: short(n) } : null; };
export async function load() {
  const [rows, shops, all, source] = await Promise.all([q("contracts"), q("pharmacies"), q("hospitals"), q("source")]); ASOF = source[0].as_of;
  const P = new Map(shops.map((r) => [r.k, { id: r.k, raw: r.p, name: trade(r.p, [r.o, r.s]), trade: [r.o, r.s].find((x) => x && !PLACE.test(x) && (x === r.o || TRADE.test(x))) ?? "", street: [r.s, r.o].filter((x) => x && !TRADE.test(x) && (x === r.s || PLACE.test(x))).map(street).join(", "), city: town(r.c), state: r.st, zip: r.z, near: r.f in COUNTIES, by: new Map() }]));
  const H = new Map(all.map(({ id }) => { const n = find(id); if (!n) throw new Error(`No name for ${id}`); return [id, { id, name: show(n), short: short(n), former: former(n).map((x) => x.name), kind: entity(n).kind, now: new Set() }]; }));
  for (const r of rows) {
    const p = P.get(r.k); if (!p) continue; if (!p.by.has(r.e)) p.by.set(r.e, { now: false, all: [], ran: [] }); const o = p.by.get(r.e); o.all.push(r);
    if (r.u === "active" || (r.u === "ended" && r.x > r.b)) o.ran.push(r); // a contract that ended before it began never ran
    if (r.u === "active") { o.now = true; H.get(r.e)?.now.add(r.k); }
  }
  for (const p of P.values()) { for (const o of p.by.values()) o.from = o.ran.map((r) => r.b).sort()[0] ?? null; p.users = [...p.by].filter(([, o]) => o.now).map(([e]) => e); }
  const same = new Map(); for (const p of P.values()) { const k = `${p.name}|${p.city}`; same.set(k, (same.get(k) ?? 0) + 1); } for (const p of P.values()) p.twin = same.get(`${p.name}|${p.city}`) > 1; // two of one name in one town are told apart by the street
  return { P, H, source: source[0] };
}
/** The unbroken stretches in which a hospital had a contract in force, in days: [first day, day after the last]. */
export function runs(o, end) {
  const out = []; for (const r of [...(o?.ran ?? [])].sort((a, b) => (a.b < b.b ? -1 : 1))) { const a = num(r.b), z = Math.min(end + 1, r.x ? num(r.x) : end + 1), last = out.at(-1); if (last && a <= last[1]) last[1] = Math.max(last[1], z); else out.push([a, z]); }
  return out;
}
/** Two hospitals and one pharmacy: when only one had a contract in force, and when both had. */
export function history(a, b) {
  const cut = [...new Set([...a, ...b].flat())].sort((x, y) => x - y), on = (l, d) => l.some(([lo, hi]) => lo <= d && d < hi), out = { a: [], b: [], both: [] };
  for (let i = 0; i < cut.length - 1; i++) { const x = on(a, cut[i]), y = on(b, cut[i]), l = out[x && y ? "both" : x ? "a" : y ? "b" : ""]; if (!l) continue; if (l.at(-1)?.[1] === cut[i]) l.at(-1)[1] = cut[i + 1]; else l.push([cut[i], cut[i + 1]]); }
  return out;
}
