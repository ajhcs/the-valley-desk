// Plans open to anyone, 2026 against 2027. In a county a plan goes on under its own number, goes on under the number Medicare's crosswalk gives, leaves the county, or ends; so one plan can be two blocks.
import { COUNTIES } from "../shared/page.js";
import { insurers } from "../shared/names.js";

export const FIPS = ["42101", "42017", "42029", "42045", "42091", "34005", "34007", "34015", "34021"];
export const CHANGES = [["fall", "Down"], ["same", "Same"], ["u1", "Up $1 to $499"], ["u2", "Up $500 to $999"], ["u3", "Up $1,000 or more"], ["leave", "Leaves county"], ["end", "Plan ends"]];
const slug = (t) => t.toLowerCase().replace(/[^a-z]+/g, "-");
const SOLD = { "Aetna Medicare": "Aetna", "Independence Blue Cross": "Independence", "Clover Health": "Clover", "Devoted Health": "Devoted", "Braven Health": "Braven", "Highmark Blue Cross Blue Shield or Highmark Blue Shield": "Highmark", "Geisinger Gold": "Geisinger", "Perennial Advantage": "Perennial", "UPMC for Life": "UPMC", "Cigna Healthcare": "HealthSpring" };
const FULL = { Independence: "Independence Blue Cross", Aetna: "Aetna", Clover: "Clover Health", Devoted: "Devoted Health", Braven: "Braven Health", UPMC: "UPMC Health Plan", Geisinger: "Geisinger Health Plan" };
const tidy = (t) => (t ? t.replace(/ \([^)]*\)$/, "").replace(/\b(DEVOTED|CHOICE|GIVEBACK|PREMIUM|CORE|EXTRAS)\b/g, (w) => w[0] + w.slice(1).toLowerCase()) : null);
const TYPE = { "Local PPO": "PPO", HMOPOS: "HMO-POS" };

/** One company a selling name, with every plan as filed. */
export function build(rows) {
  const plans = rows.map((r) => {
    const short = SOLD[r.sold ?? r.org] ?? r.sold ?? r.org, k0 = JSON.parse(r.k0 ?? "[]"), k1 = JSON.parse(r.k1 ?? "[]");
    return { ...r, k0, k1, co: slug(short), short, by: JSON.parse(r.by_county ?? "{}"), name: tidy(r.name1 ?? r.name0), was: tidy(r.name0), a: r.own0 ?? r.wide0, b: r.own1 ?? r.wide1, isNew: !r.k0, type: TYPE[r.type] ?? r.type,
      number: `${r.plan}${r.id.endsWith("_0") ? "" : `-${r.id.split("_")[2]}`}`, parent: insurers[r.parent]?.name ?? null, parent_raw: r.parent };
  });
  // Two plans of one name are told apart by where they are sold: by state where that settles it, else by county.
  const sold = (p) => (p.k0.length ? p.k0 : p.k1), said = (l) => (l.length === 5 && l.every((f) => f > "4") ? "Pennsylvania" : l.length === 4 && l.every((f) => f < "4") ? "New Jersey" : l.map((f) => COUNTIES[f]).join(", "));
  for (const twins of Map.groupBy(plans, (p) => p.name).values()) if (twins.length > 1) { const at = twins.map((p) => said(sold(p)) + (p.isNew ? ", new for 2027" : "")); twins.forEach((p, i) => { p.name = `${p.name} (${at.indexOf(at[i]) === at.lastIndexOf(at[i]) ? at[i] : p.number})`; }); }
  // A plan whose members Medicare moves to another number is followed to that number's 2027 limit.
  for (const p of plans) if (p.k0.length && p.fate === "continues under a different number") p.to = plans.find((x) => x.plan === p.next && x.b !== null && p.k0.every((f) => x.k1.includes(f))) ?? null;
  const cos = new Map(); for (const p of plans) if (!cos.has(p.co)) cos.set(p.co, { id: p.co, short: p.short, name: FULL[p.short] ?? p.short });
  // Two selling names of one parent know each other, so that neither is taken for a stranger.
  for (const c of cos.values()) { const up = insurers[plans.find((p) => p.co === c.id && p.parent)?.parent_raw]?.short, kin = [...cos.values()].find((x) => x !== c && x.short === up); if (kin) { c.kin = kin.id; kin.kin = c.id; c.short = `${c.short} (${kin.short})`; c.name = `${c.name} (${kin.name})`; } }
  return { plans, cos };
}
export const changeOf = (r) => (r.b === null ? (r.p.fate === "ended" ? "end" : "leave") : r.b < r.a ? "fall" : r.b === r.a ? "same" : r.b - r.a < 500 ? "u1" : r.b - r.a < 1000 ? "u2" : "u3");

/** The rows for one county, or for all nine: { id, plan, co, n, a, b, change }. n is null where Medicare withheld every count. */
export function cut({ plans }, county) {
  const on = county ? [county] : FIPS, out = [];
  for (const p of plans) {
    if (p.isNew) { const at = p.k1.filter((f) => on.includes(f)); if (at.length) out.push({ id: `${p.id}.new`, p, co: p.co, n: null, a: null, b: p.b, change: "new", at, hid: [] }); continue; }
    const here = p.k0.filter((f) => on.includes(f)), sold = (p.to ?? p).k1, kept = here.filter((f) => sold.includes(f)), gone = here.filter((f) => !sold.includes(f));
    for (const [at, tail] of [[kept, ""], [gone, ".end"]]) if (at.length) {
      const seen = at.filter((f) => p.by[f] !== undefined), r = { id: p.id + tail, p, co: p.co, n: seen.length ? seen.reduce((t, f) => t + p.by[f], 0) : null, a: p.a, b: tail ? null : (p.to ?? p).b, at, hid: at.filter((f) => p.by[f] === undefined) };
      r.change = changeOf(r); out.push(r);
    }
  }
  return out;
}
export const members = (rows) => rows.reduce((t, r) => t + (r.n ?? 0), 0);
/** The limit of the median member, among those whose plan goes on in 2027. */
export function middle(rows, k) {
  const l = rows.filter((r) => r.n && r.b !== null).sort((x, y) => x[k] - y[k]), half = members(l) / 2; let t = 0;
  for (const r of l) { t += r.n; if (t >= half) return r[k]; }
  return null;
}
export const places = (l) => (l.length === 9 ? "all nine counties" : l.map((f) => COUNTIES[f]).join(", "));
/** People enrolled in a county where their plan is not sold; they have no limit there to follow. */
export const astray = ({ plans }, county) => { const seen = new Map(); for (const p of plans) if (!p.isNew) { const m = seen.get(p.plan) ?? { by: p.by, k: [] }; m.k.push(...p.k0); seen.set(p.plan, m); } return [...seen.values()].reduce((t, m) => t + Object.entries(m.by).reduce((z, [f, n]) => z + ((!county || f === county) && !m.k.includes(f) ? n : 0), 0), 0); };
