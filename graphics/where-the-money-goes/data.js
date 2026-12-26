import { filingOrder } from "../shared/filing-order.js";
// The returns, the ways to cut $100 of spending, and what each filer is called.
import { find, entity, former, plain, comparableFiler, filerRole } from "../shared/names.js";

/* A supply bill can stand on line 13 at one hospital and on line 24 at the next, so lines 13, 14 and 24 are one piece. Order: near enough from the largest to the smallest for the middle hospital in 2025; it stays the same in every year. */
export const CUTS = {
  buys: { name: "What it buys", at: "line", pieces: [
    { id: "pay", name: "Pay before benefits", of: ["5", "6", "7"], form: "lines 5 to 7" },
    { id: "supplies", name: "Supplies and other costs", of: ["13", "14", "24a", "24b", "24c", "24d", "24e", "24z"], form: "lines 13, 14 and 24" },
    { id: "services", name: "Outside services", of: ["11a", "11b", "11c", "11d", "11e", "11f", "11g"], form: "line 11" },
    { id: "benefits", name: "Benefits and payroll taxes", of: ["8", "9", "10"], form: "lines 8 to 10" },
    { id: "depreciation", name: "Depreciation", of: ["22"], form: "line 22" },
    { id: "insurance", name: "Insurance", of: ["23"], form: "line 23" },
    { id: "occupancy", name: "Occupancy", of: ["16"], form: "line 16" },
    { id: "interest", name: "Interest", of: ["20"], form: "line 20" },
    { id: "grants", name: "Grants and affiliates", of: ["1", "2", "3", "4", "21"], form: "lines 1 to 4 and 21" },
    { id: "outreach", name: "Ads, travel, meetings, royalties", of: ["12", "15", "17", "18", "19"], form: "lines 12, 15 and 17 to 19" },
  ] },
  uses: { name: "What it is for", at: "use", pieces: [
    { id: "programs", name: "Programs, including patient care", brief: "Programs", form: "column B" },
    { id: "management", name: "Management and general, as each filer reports it", brief: "Management and general", form: "column C" },
    { id: "fundraising", name: "Fundraising", form: "column D" },
  ] },
};
export const LINES = [["1", "Grants to U.S. organizations"], ["2", "Grants to people in the U.S."], ["3", "Grants abroad"], ["4", "Benefits paid to members"], ["5", "Officers and directors"], ["6", "Other insiders"], ["7", "Salaries and wages"], ["8", "Pensions"], ["9", "Other employee benefits"], ["10", "Payroll taxes"],
  ["11a", "Management fees"], ["11b", "Legal fees"], ["11c", "Accounting fees"], ["11d", "Lobbying fees"], ["11e", "Fundraising fees"], ["11f", "Investment managers"], ["11g", "All other outside services"], ["12", "Advertising"], ["13", "Office expenses"], ["14", "Information technology"], ["15", "Royalties"], ["16", "Occupancy"], ["17", "Travel"], ["18", "Travel for officials"], ["19", "Conferences and meetings"], ["20", "Interest"], ["21", "Payments to affiliates"], ["22", "Depreciation"], ["23", "Insurance"],
  ["24a"], ["24b"], ["24c"], ["24d"], ["24e"], ["24z", "Rest of line 24"]];
const NAMED = new Map(LINES);
export const UNIVERSITY = "231352685";
/** The fiscal years in which a filer had a hospital here and filed for it, where that is not every year: null for returns from before a hospital opened. Tower Health bought its hospitals here in October 2017. */
const LIFE = { 883155785: null, 204193243: null, 232201344: [2018, 9999], 231396794: [0, 2012], 465338502: [2013, 9999], 210634572: [0, 2018], 883577015: [2023, 9999] };
const lifeOf = (ein) => (ein in LIFE ? LIFE[ein] ?? [0, 9999] : [0, 9999]);
/** What a return covers, where it is more or less than the hospital that people know. */
const COVERS = { parent: "a parent whose hospitals file their own returns", outside: "mostly hospitals outside the nine counties", university: "the university without its hospitals" };
export const pieceOf = (cut, id) => CUTS[cut].pieces.find((p) => p.id === id);
const curly = (t) => t.replaceAll("'", "’"), sum = (l) => l.reduce((n, v) => n + v, 0), blank = (v) => v === null || v === undefined;

function whoIs(ein) {
  const f = entity(find(`filing-organization:${ein}`)), own = f.relations.filter((r) => r.relation === "files for").map((r) => entity(r.to)), e = own.find((x) => x.kind === "university") ?? own[0], up = e.relations.find((r) => ["part of", "joined"].includes(r.relation));
  const role = filerRole(ein), other = !comparableFiler(ein), early = LIFE[ein] === null, filed = curly(f.name), name = other ? (ein === "232331531" ? filed : filed.replace(/, Inc\.$/, "")) : curly(plain(e.id).replace(" (former)", ""));
  return { ein, name, short: ein === UNIVERSITY ? "Univ. of Pennsylvania" : other ? BRIEF[ein] ?? name : curly(e.short), filed, life: lifeOf(ein), covers: ein === UNIVERSITY ? "the whole university with the Hospital of the University of Pennsylvania" : other ? COVERS[role] : early ? "before its hospital opened" : ein === "232201344" ? "its hospitals in the nine counties, not Reading Hospital" : "", number: `${ein.slice(0, 2)}-${ein.slice(2)}`, whole: ein === UNIVERSITY || other || early, group: /\bGroup\b/.test(f.name),
    parent: up ? curly(entity(up.to).name) : "", words: [name, filed, ein, `${ein.slice(0, 2)}-${ein.slice(2)}`, ...own.flatMap((x) => [x.name, x.short, ...former(x.id).map((n) => n.name), ...x.spellings.map((s) => s.text)]), up ? entity(up.to).name : ""].filter(Boolean) };
}
/** Short names of the filers that are not one hospital or group of them here: the hospital’s own short name would mislead. */
const BRIEF = { 232290323: "Jefferson Health Corp.", 232239131: "Northeast System", 231352651: "Thomas Jefferson Univ.", 232331531: "Main Line Health, Inc.", 232814503: "Main Line Health System", 232825881: "Temple Health parent", 232212638: "Trinity Mid-Atlantic", 351443425: "Trinity Health", 510103684: "ChristianaCare", 208065139: "Prime Healthcare", 362193608: "Shriners, all hospitals", 231352213: "St. Luke’s Bethlehem", 232384282: "St. Luke’s parent", 222442036: "Kennedy parent", 223524939: "Virtua parent", 232467337: "Fox Chase parent" };
/** Of two returns for one filer in a year the longer period stands, then the one that replaced the other, then the one marked amended. */
export function gather(filings, amounts, words) {
  const by = new Map(amounts.map((r) => [r.id, r])), who = new Map(), returns = new Map();
  for (const f of [...filings].sort((a, b) => b.replaced - a.replaced || filingOrder(a.id, b.id))) {
    if (!who.has(f.ein)) who.set(f.ein, whoIs(f.ein)); const v = by.get(f.id); if (!v?.total) continue; const life = lifeOf(f.ein); if (+f.e.slice(0, 4) < life[0] || +f.e.slice(0, 4) > life[1]) continue;
    const r = { ...f, v, year: +f.e.slice(0, 4), months: Math.round((Date.parse(f.e) - Date.parse(f.s)) / 2629.8e6), words: words[f.id] ?? {} }, key = `${f.ein} ${r.year}`, was = returns.get(key);
    if (was && was.months > r.months) continue; if (was && was.e === r.e) r.first = was; returns.set(key, r);
  }
  const all = [...returns.values()], years = [...new Set(all.map((r) => r.year))].sort((a, b) => b - a);
  return { who, years, all, at: (ein, year) => returns.get(`${ein} ${year}`) ?? null, yearsOf: (ein) => years.filter((y) => returns.has(`${ein} ${y}`)) };
}
export const lineName = (r, n) => NAMED.get(n) ?? (r?.words[n.slice(-1)] ? curly(r.words[n.slice(-1)]) : "Named on the return");
/** The return's data cuts a filer's words at 23 or 30 letters. On the drawing a cut-off phrase ends at its last sure word; the lists keep it as filed. */
const CUT = { "equipment rental and ma": "Equipment rental", "equip rental and mainte": "Equipment rental and maintenance", "equipment repair and ma": "Equipment repair", "equipment repair & main": "Equipment repair", "affiliate subsidized ph": "Affiliate subsidized", "affiliated physicians s": "Affiliated physicians", "affilitated physician s": "Affiliated physician", "dues, books, subscripti": "Dues, books, subscriptions", "health & sr. services a": "Health & Sr. Services", "implicit price concessi": "Implicit price concession", "joint commission (jcaho": "Joint Commission", "legal settlements/accru": "Legal settlements", "liabilities forgiven or": "Liabilities forgiven", "loss on disposal of fix": "Loss on disposal", "loss on fixed asset dis": "Loss on fixed assets", "loss on the extinguishm": "Loss on extinguishment", "medicaid assessment exp": "Medicaid assessment", "medicare assessment exp": "Medicare assessment", "medical supplies & drug": "Medical supplies and drugs", "medical supplies expens": "Medical supplies expense", "medical/surgical & admi": "Medical and surgical", "minor non-medical equip": "Minor non-medical equipment", "minor non-medical suppl": "Minor non-medical supplies", "office equipment, renta": "Office equipment, rental", "pa quality assessment t": "PA quality assessment", "puch svcs, contract lab": "Purchased services", "repairs & maint contrac": "Repairs and maintenance contracts", "total drugs/pharmaceuti": "Total drugs and pharmaceuticals", "total maintenance & hou": "Total maintenance", "unrelated business inco": "Unrelated business income", "virtua health allocatio": "Virtua Health allocation", "virtua hlth allocation": "Virtua Health allocation", "hospital fee pilot prog": "Hospital fee pilot program", "county option assessment progr": "County option assessment program" };
export const wholeWords = (t) => CUT[t.toLowerCase()] ?? t;
/** Dollars of a piece; null when every line of it was left blank. */
export const dollars = (r, cut, id) => { if (!r) return null; if (cut === "uses") return blank(r.v[id]) ? null : r.v[id]; const l = pieceOf(cut, id).of.map((n) => r.v[`l${n}`]).filter((v) => !blank(v)); return l.length ? sum(l) : null; };
export const per = (r, v) => (blank(v) ? null : (100 * v) / r.v.total);
export const share = (r, cut, id) => per(r, dollars(r, cut, id));
/** The parts a piece is made of, largest first: lines of the form, or for a use the pieces of what it buys. */
export function inside(r, cut, id, uses) {
  if (!r) return [];
  if (cut === "buys") return pieceOf(cut, id).of.map((n) => ({ id: n, n: n === "24z" ? "24" : n, name: lineName(r, n), usd: r.v[`l${n}`] })).filter((x) => x.usd).sort((a, b) => b.usd - a.usd);
  if (!uses) return []; return CUTS.buys.pieces.map((p) => ({ id: p.id, name: p.name, usd: sum(uses.filter((u) => u.id === r.id && u.u === id && p.of.includes(u.n)).map((u) => u.v)) })).filter((x) => x.usd).sort((a, b) => b.usd - a.usd);
}
export const middle = (l) => { const s = [...l].sort((a, b) => a - b), n = s.length; return n ? (s[(n - 1) >> 1] + s[n >> 1]) / 2 : null; };
/** Whether a filer stands beside the others: the hospital filers and the University of Pennsylvania always, a parent or a filer from elsewhere only while it is one of the two. */
export const beside = (d, ein) => !d.who.get(ein).whole || ein === UNIVERSITY || d.pair().includes(ein);
/** A return with no wages on line 7 that names its personnel cost on line 24: its pay and benefits stand among other costs, so those three pieces are no comparison with another filer’s. */
export const moved = (r, cut, id) => cut === "buys" && ["pay", "benefits", "supplies"].includes(id) && !r.v.l7 && Object.values(r.words).some((t) => /personnel cost/i.test(t));
/** Every filer for a year with its share, and the middle of the hospital filers that entered an amount. Returns that cover more than hospitals here, or none yet, are never counted. */
export function field(d, year, cut, id) {
  const rows = [...d.who.keys()].map((ein) => { const r = d.at(ein, year); return { ein, r, v: share(r, cut, id) }; }), held = rows.filter((x) => x.r), away = held.filter((x) => !d.who.get(x.ein).whole && moved(x.r, cut, id)).map((x) => x.ein), seen = held.filter((x) => x.v !== null && beside(d, x.ein) && !away.includes(x.ein)), of = seen.filter((x) => !d.who.get(x.ein).whole && !away.includes(x.ein));
  return { rows, seen, of, away, n: of.length, blank: held.filter((x) => x.v === null && !d.who.get(x.ein).whole).length, mid: middle(of.map((x) => x.v)) };
}
/** The place of one hospital filer among those that entered an amount, 1 the highest; null for the university, a blank and a year without a return. */
export function standing(D, f, ein) {
  const of = f.of, me = of.find((x) => x.ein === ein); if (!me) return null;
  const n = of.length, up = of.filter((x) => x.v > me.v).length, tied = of.filter((x) => x.v === me.v).length > 1, low = of.some((x) => x.v < me.v), nth = (i) => `${i}${i % 100 > 10 && i % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][i % 10] ?? "th"}`;
  return { rank: up + 1, n, tied, words: `${tied ? "tied for " : ""}${!up ? "highest" : low ? `${nth(up + 1)} highest` : "lowest"}` };
}
/** $39.48; below half a cent it says so, and a true zero is $0. */
export const usd = (v) => (blank(v) ? "left blank" : v === 0 ? "$0" : Math.abs(v) < .005 ? "<$0.01" : `${v < 0 ? "−" : ""}$${Math.abs(v).toFixed(2)}`);
export const big = (v) => (v >= 999.5e6 ? `$${(v / 1e9).toFixed(2)} billion` : `$${(v / 1e6).toFixed(1)} million`);
export const full = (v) => (blank(v) ? "left blank" : `${v < 0 ? "−" : ""}$${Math.abs(Math.round(v)).toLocaleString("en-US")}`);
export const day = (t) => new Date(t).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" });
/** The difference of the two figures as they are shown. */
export const apart = (a, b) => `$${(Math.abs(Math.round(a * 100) - Math.round(b * 100)) / 100).toFixed(2)}`;
