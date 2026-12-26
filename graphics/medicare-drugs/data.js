import { q } from "../shared/page.js";

/* An item is what a reader can choose: one condition, a whole illness (every condition in it), or the skin substitutes, which have no drug label.
   A drug is counted for an item when its label names one of the item's conditions, and "alone" when its label names nothing outside the item. */

const ILLNESS = { cancer: "Cancer of any kind", blood: "Blood disorders", eye: "Eye disease", neurology: "Nerve and brain disorders", rheumatology: "Arthritis and joint disease", immunology: "Immune disorders", infection: "Infections", bone: "Bone disease", dermatology: "Skin disease", gastroenterology: "Bowel disease", respiratory: "Lung and airway disease", cardiovascular: "Heart and circulation disease", endocrine: "Hormone disorders", urology: "Bladder disorders", allergy: "Allergies" };
const NAME = { acute_radiation_syndrome: "Acute radiation syndrome", tumor_agnostic_solid: "Solid tumors at any site", neuroendocrine_tumors: "Neuroendocrine tumors", chemotherapy_myelosuppression: "Low blood counts from chemotherapy", crohns_disease: "Crohn’s disease", neovascular_amd: "Wet macular degeneration (AMD)", geographic_atrophy: "Geographic atrophy (dry AMD)", vasculitis_anca: "ANCA vasculitis" };
export const SKIN = "skin_substitutes";
const own = /^(Hodgkin|Crohn|Merkel|Graves)/;
export const lower = (t) => (/^[A-Z][a-z]/.test(t) && !own.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
const plain = (p) => p.replace(/\\b|\\|\(\?[^)]*\)\??|[?^$]/g, "").replace(/[()|[\]{}.;,*]/g, " ").replace(/\s+/g, " ").trim();
/* One billing code can cover several products: name each of them. */
const PROPER = { "ARALAST NP": "Aralast NP", "PROLASTIN-C LIQUID": "Prolastin-C", ZEMAIRA: "Zemaira", PROLIA: "Prolia", XGEVA: "Xgeva", GAMMAKED: "Gammaked", "GAMUNEX-C": "Gamunex-C", REMICADE: "Remicade", INFLIXIMAB: "infliximab", ELIGARD: "Eligard", "LUPRON DEPOT": "Lupron Depot" };
const together = (labels) => { const n = [...new Set(labels.map((l) => l.name.replace(/ \(.*\)| \d+%/g, "")))].map((t) => PROPER[t]); return n.length > 1 && n.every(Boolean) ? `${n.slice(0, -1).join(", ")} and ${n.at(-1)}` : null; };
const sum = (a) => a.reduce((s, d) => s + d.usd, 0);

export async function load() {
  const [rows, conds, [share]] = await Promise.all([q("drugs"), q("conditions"), q("share")]);
  const conditions = new Map(conds.map((c) => [c.key, { key: c.key, name: NAME[c.key] ?? c.label.replaceAll("tumour", "tumor").replaceAll("'", "’"), illness: c.grp, words: JSON.parse(c.words ?? "[]").map(plain) }]));
  const drugs = rows.map((d) => {
    const labeled = d.basis === "fda_label", brand = together(JSON.parse(d.labels ?? "[]")) ?? d.brand.replace(/,? per square centimeter/i, "").replace(/ \((J|Q)\d{4}\)/, "").replace(/ \(2 Syringes\)/, "").replace("NPlate", "Nplate").replace("Eylea Hd", "Eylea HD").replace(" Lar ", " LAR ").replace("Envarsus Xr", "Envarsus XR");
    return { id: d.code, code: d.code, name: brand, short: brand.replace("graft or membrane wrap", "graft or wrap").replace(/^(Prolia|Gammaked|Remicade) and /, "$1, "), generic: d.generic, usd: d.usd, labeled, on: labeled ? JSON.parse(d.conditions).filter((k) => conditions.has(k)).sort((a, b) => conditions.get(a).name.localeCompare(conditions.get(b).name)) : [], words: JSON.parse(d.words ?? "{}"), labels: JSON.parse(d.labels ?? "[]"), note: d.note?.replace("is not read", "is not counted here").replace("are not read", "are not counted here"), setting: JSON.parse(d.setting ?? "[]") };
  });
  const items = new Map(), add = (id, name, set, more) => {
    const has = id === SKIN ? drugs.filter((d) => !d.labeled) : drugs.filter((d) => d.on.some((k) => set.has(k))); if (!has.length) return;
    const alone = id === SKIN ? [] : has.filter((d) => d.on.every((k) => set.has(k)));
    items.set(id, { id, name, set, has, alone, all: sum(has), only: id === SKIN ? null : sum(alone), kids: [], ...more });
  };
  for (const [g, name] of Object.entries(ILLNESS)) { const set = new Set([...conditions.values()].filter((c) => c.illness === g && drugs.some((d) => d.on.includes(c.key))).map((c) => c.key)); if (set.size > 1) add(g, name, set, { illness: true }); }
  for (const c of conditions.values()) { add(c.key, c.name, new Set([c.key]), { parent: items.has(c.illness) ? c.illness : null, words: c.words }); if (items.has(c.key)) items.get(c.illness)?.kids.push(items.get(c.key)); }
  add(SKIN, "Skin substitutes", new Set(), { words: ["chronic wounds", "wound"] });
  for (const i of items.values()) i.kids.sort((a, b) => b.all - a.all);
  return { drugs, conditions, items, share: share.share, whole: share.last === share.n, total: sum(drugs), by: new Map(drugs.map((d) => [d.id, d])), latest: drugs.flatMap((d) => d.labels.map((l) => l.effective_date)).sort().at(-1) };
}

/** The drugs of two items on one line, each once: a's own at one end, b's own at the other, the drugs labeled for both between them. */
export function arrange(a, b) {
  const all = [...new Set([...a.has, ...b.has])], A = new Set(a.has), B = new Set(b.has), sa = new Set(a.alone), sb = new Set(b.alone);
  const zone = (d) => (A.has(d) && B.has(d) ? 1 : A.has(d) ? 0 : 2), rows = all.map((d) => ({ d, zone: zone(d), a: A.has(d), b: B.has(d), sa: sa.has(d), sb: sb.has(d) }));
  const few = (p, q) => p.d.on.length - q.d.on.length || p.d.usd - q.d.usd, inA = rows.some((r) => r.zone === 1 && r.sa), inB = rows.some((r) => r.zone === 1 && r.sb);
  rows.sort((p, q) => p.zone - q.zone || (p.zone === 0 ? (inA ? p.sa - q.sa : q.sa - p.sa) || few(p, q) : p.zone === 2 ? (inB ? q.sb - p.sb : p.sb - q.sb) || few(q, p) : q.sa - p.sa || p.sb - q.sb || few(p, q)));
  const both = rows.filter((r) => r.zone === 1).map((r) => r.d);
  return { rows, both, shared: sum(both), total: sum(all) };
}
