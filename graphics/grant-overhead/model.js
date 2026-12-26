// What a project is, which projects are counted, and what a recipient's projects come to in a year.
export const IC = { NS: "National Institute of Neurological Disorders and Stroke", AG: "National Institute on Aging", MH: "National Institute of Mental Health", AR: "National Institute of Arthritis and Musculoskeletal and Skin Diseases", DK: "National Institute of Diabetes and Digestive and Kidney Diseases", EB: "National Institute of Biomedical Imaging and Bioengineering", ES: "National Institute of Environmental Health Sciences", GM: "National Institute of General Medical Sciences", HL: "National Heart, Lung, and Blood Institute", AI: "National Institute of Allergy and Infectious Diseases", DE: "National Institute of Dental and Craniofacial Research", CA: "National Cancer Institute", EY: "National Eye Institute", HD: "National Institute of Child Health and Human Development", DA: "National Institute on Drug Abuse", AA: "National Institute on Alcohol Abuse and Alcoholism", DC: "National Institute on Deafness and Other Communication Disorders", HG: "National Human Genome Research Institute", NR: "National Institute of Nursing Research", MD: "National Institute on Minority Health and Health Disparities", TR: "National Center for Advancing Translational Sciences", LM: "National Library of Medicine", AT: "National Center for Complementary and Integrative Health", OD: "NIH Office of the Director", TW: "Fogarty International Center", RM: "NIH Common Fund" };
const TYPE = { R01: "standard research grant", R37: "long-term research grant", RF1: "multi-year research grant", R35: "long-term investigator grant", R56: "bridge research grant", UH3: "staged cooperative agreement", UG3: "staged cooperative agreement", R61: "staged research grant", R33: "staged research grant", R21: "exploratory grant", R03: "small research grant", R34: "planning grant", R15: "smaller-institution research grant", R16: "institution-building research grant", P01: "research program of several projects", P30: "center core grant", P50: "specialized center", U54: "specialized center", U19: "research program of several projects", U01: "research cooperative agreement", U24: "research resource agreement", F30: "doctoral fellowship", F31: "doctoral fellowship", F32: "postdoctoral fellowship", F99: "transition fellowship", K00: "transition fellowship", T32: "training grant", T34: "undergraduate training grant", T35: "short-term training grant", TL1: "training grant", K12: "career training program", R00: "early-career transition award", K99: "early-career transition award", R25: "education grant", R13: "conference grant", S10: "equipment grant", UL1: "clinical research center", N01: "research contract", DP1: "director’s pioneer award", DP2: "new innovator award", DP5: "early independence award" };
export const KINDS = { r01: "standard research grants (R01)", other: "other awards", learn: "training and career awards", all: "awards of every kind" };
const learn = (act) => /^[FKT]/.test(act) || ["R00", "R25", "R90", "D43", "UE5"].includes(act);
export const kindOf = (core) => (core.startsWith("R01") ? "r01" : learn(core.slice(0, 3)) ? "learn" : "other");
export const typeOf = (core) => TYPE[core.slice(0, 3)] ?? (core.startsWith("K") ? "career award" : learn(core.slice(0, 3)) ? "training award" : "research award");
/** Fewer projects than this, and the average says so. */
export const FEW = 10;
/** Two sets that are never read against each other: universities, and hospitals with research institutes. Each holds the recipients with two or more R01 projects in fiscal 2025. */
export const SETS = { universities: ["upenn", "temple-university", "thomas-jefferson-university", "drexel", "princeton-university", "rowan-university", "rowan-virtua-som"], institutes: ["chop", "fox-chase", "wistar", "coriell", "monell", "limr", "wills-eye-hospital"] };
export const SAY = { universities: "universities", institutes: "hospitals and institutes" }, ROWAN = ["rowan-university", "rowan-virtua-som"];
export const sum = (l, k) => l.reduce((t, r) => t + r[k], 0);
/** Cents of overhead for each dollar of research: all of one over all of the other. */
export const cents = (l) => { const d = sum(l, "direct"); return d > 0 ? (100 * sum(l, "overhead")) / d : null; };
/** One decimal, the same everywhere. */
export const one = (v) => (Math.round(v * 10 + 1e-9) / 10).toFixed(1), c1 = (v) => `${one(v)}¢`;

/** The notes for a choice: one for each recipient, its projects by overhead per dollar, highest first, and which of them are left out. */
export function notes(rows, years, { kind, set, year, joined, out }) {
  const both = joined && set === "universities", ids = both ? SETS[set].filter((id) => id !== ROWAN[1]) : SETS[set], fits = (core) => kind === "all" || kindOf(core) === kind;
  return ids.map((id) => {
    const mine = (org) => org === id || (both && id === ROWAN[0] && org === ROWAN[1]);
    const l = rows.filter((r) => mine(r.org) && fits(r.core)).sort((a, b) => b.rate - a.rate || b.direct - a.direct || (a.core < b.core ? -1 : 1)), total = sum(l, "direct");
    const big = [...l].sort((a, b) => b.direct - a.direct), top = big.length > 1 && big[0].direct > big[1].direct ? big[0] : null, gone = new Set(out.includes("largest") ? (top ? [top.id] : []) : out);
    let at = 0; const parts = l.map((r) => { const p = { r, a: at, b: at + r.direct / total, on: !gone.has(r.id) }; at = p.b; return p; });
    // Projects at one rate, to a tenth of a cent, lie together: a shelf in the edge.
    const same = new Map(); for (const p of parts) { const k = one(p.r.rate), s = same.get(k) ?? { rate: p.r.rate, a: p.a, b: p.b }; s.b = p.b; same.set(k, s); }
    const kept = l.filter((r) => !gone.has(r.id)), over = new Map(); for (const y of years) if (mine(y.org) && fits(y.act)) { const s = over.get(y.year) ?? over.set(y.year, []).get(y.year); s.push(y); }
    return { id, l, parts, shelves: [...same.values()], kept, gone, top, avg: cents(kept), every: cents(l), direct: sum(kept, "direct"), total, years: new Map([...over].map(([y, s]) => [y, cents(s)])), counts: new Map([...over].map(([y, s]) => [y, sum(s, "n")])) };
  });
}
/** How far overhead runs past the edge at a depth from 0 to 1. */
export const reach = (n, t) => { const { parts } = n; let lo = 0, hi = parts.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (parts[m].b < t) lo = m + 1; else hi = m; } return parts[lo] ?? null; };
