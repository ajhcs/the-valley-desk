import { q } from "../shared/page.js";
import { show, short, former, entity, rollup } from "../shared/names.js";

/* Medicare's own words for a type of service, in sentence case. "None" holds the codes Medicare gives no type. */
export const NONE = "None", LISTS_MOST = 38, STAY = "Stay";
const TOP = { "E&M": "Office, ER and hospital visits", DME: "Equipment and supplies", Imaging: "Imaging", Procedure: "Procedures", Test: "Lab and other tests", Treatment: "Treatments and injected drugs", Anesthesia: "Anesthesia", Other: "Ambulance and other services", [NONE]: "No type given by Medicare", [STAY]: "Hospital stays" };
const HOW = { SURG: "Stays for surgery", MED: "Stays for medical care", "": "No longer used by Medicare" };
const BODY = { PRE: "Transplants, ECMO and tracheostomy", "01": "Brain and nerves", "02": "Eye", "03": "Ear, nose, mouth and throat", "04": "Lungs and breathing", "05": "Heart and circulation", "06": "Digestive system", "07": "Liver, bile ducts and pancreas", "08": "Bones, joints and muscles", "09": "Skin and breast", 10: "Hormones, nutrition and metabolism", 11: "Kidney and urinary tract", 12: "Male reproductive system", 13: "Female reproductive system", 14: "Pregnancy and childbirth", 15: "Newborns", 16: "Blood and immune system", 17: "Blood cancers and other tumors", 18: "Infections", 19: "Mental illness", 20: "Alcohol and drug use", 21: "Injuries, poisoning and drug effects", 22: "Burns", 23: "Rehabilitation and other contact with care", 24: "Multiple serious injuries", 25: "HIV" };
/* Medicare's title for a stay, which may be shown, without its capitals and initials. */
const stay = (t) => { const s = t.toLowerCase().replace(/cc\/mcc/g, "complications").replace(/\bmcc\b/g, "major complications").replace(/\bcc\b/g, "complications").replace(/c\.d\.e\./g, "bile duct exploration").replace(/o\.r\. /g, "operating room ").replace(/\b(ecmo|ptca|aicd|cns|hiv|d&c|uri)\b/g, (x) => x.toUpperCase()).replace(/\btpa\b/g, "tPA").replace(/t-cell/g, "T-cell").replace(/\(car\)/g, "(CAR)"); return s[0].toUpperCase() + s.slice(1); };
/* Operations with a hospital-stay code of their own: the plainest stay for each, matched by the desk from Medicare's titles. */
const joint = ["470", "Hospital stay, hip or knee"], again = ["468", "Hospital stay, hip or knee revision"], gall = ["419", "Hospital stay, gallbladder removal"], weight = ["621", "Hospital stay, weight-loss surgery"];
export const TWIN = { 27447: joint, 27446: joint, 27130: joint, 27486: again, 27487: again, 27134: again, 27137: again, 27138: again, 23472: ["483", "Hospital stay, major arm joint surgery"], 59510: ["788", "Hospital stay, cesarean delivery"], 59400: ["807", "Hospital stay, vaginal delivery"], 47562: gall, 47563: gall, 43775: weight, 43644: weight };
/* Kinds of code that are left out, by what they are. */
export const LEFT = { CDT: "dental code", NDC: "drug package code", RC: "revenue code", APC: "outpatient payment group", "APR-DRG": "APR hospital-stay code", "TRIS-DRG": "TRICARE hospital-stay code", HIPPS: "rehabilitation payment code", ICD10CM: "diagnosis code", ICD10PCS: "inpatient procedure code" };
const ODD = { "E&M - Miscellaneous": "Other visits", "Imaging - Miscellaneous": "Other imaging", "Test - Miscellaneous": "Other tests", "Treatment - Miscellaneous": "Other treatments", "Injections and Infusions (nononcologic)": "Injections and infusions, not for cancer", "Magnetic Resonance": "Magnetic resonance (MRI)", "CT Scan": "CT scans", Nuclear: "Nuclear imaging", "Other DME": "Other equipment", "No RBCS Family": "Not in a named family", "Arthroplasty - Knee": "Knee arthroplasty", "Arthroplasty - Hip": "Hip arthroplasty" };
const PART = { "rothman-orthopaedic-specialty-hospital-mri": "MRI", "rothman-orthopaedic-specialty-hospital-pre-admission-testing": "pre-admission testing", "rothman-orthopaedic-specialty-hospital-surgery": "surgery", "temple-women-families-hospital": "women and families", "temple-university-hospital-main-campus": "main campus" };
const KEEP = /^(CT|CTA|CT\/CTA|MRI|MRI\/MRA|PET|DNA\/RNA|ICD|ESRD|FQHC|SNF|PT|PT\/OT|COVID|CPAP|PCI|A-V|GI|E&M|X-ray|Mohs|Doppler|\(TTE\/TEE\)|New|II)$/;
export const tidy = (t) => ODD[t] ?? t.replace(/PET- /, "PET - ").replace(/E&M/g, "visits").split(" - ").join(", ").split(" ").map((w, i) => (i === 0 || KEEP.test(w.replace(/[,()]/g, "")) || KEEP.test(w) || (w === "New") ? (w === "New" ? "new" : w) : w.toLowerCase())).join(" ");
const PLAIN = { arthroplasty: "joint replacement", "ct/cta": "cat scan", echocardiography: "heart ultrasound echo", "e&m": "visit", mammography: "mammogram breast", colonoscopy: "colon", "lower gi endoscopy": "colonoscopy colon", "upper gi endoscopy": "egd stomach scope", magnetic: "mri", cholecystectomy: "gallbladder", "vaginal delivery": "birth", cesarean: "c-section birth" };

export async function load() {
  const [rows, lists, stays, later, [unread], dates] = await Promise.all([q("codes"), q("lists"), q("stays"), q("later"), q("unread"), q("dates")]);
  const systems = new Map();
  for (const r of dates) for (const code of r.codes.split(",")) systems.set(code, r.system);
  const C = [], root = { key: "", name: "All services", kids: [], codes: [], up: null };
  const child = (up, id, name) => { const key = up.key ? `${up.key}|${id}` : id; let n = up.kids.find((k) => k.key === key); if (!n) up.kids.push(n = { key, id, name, kids: [], codes: [], up }); return n; };
  for (const r of rows) {
    const a = child(root, r.cat ?? NONE, TOP[r.cat ?? NONE] ?? r.cat), b = r.cat ? child(a, r.sub, tidy(r.sub)) : null, c = b ? child(b, r.fam, tidy(r.fam)) : null;
    for (const p of r.codes.split(",")) { const [code, n] = p.split(":"), o = { code, system: systems.get(code), n: Number(n), i: C.length, top: a, sub: b, fam: c, leaf: c ?? a }; C.push(o); for (const g of [root, a, b, c]) g?.codes.push(o); }
  }
  for (const r of stays) { const how = r.type === "SURG" || r.mdc === "PRE" ? "SURG" : r.title ? "MED" : "", a = child(root, STAY, TOP[STAY]), b = child(a, how, HOW[how]), c = how ? child(b, r.mdc || "any", BODY[r.mdc] ?? "Not tied to one part of the body") : null, o = { code: r.code, system: "MS-DRG", n: r.n, i: C.length, top: a, sub: b, fam: c, leaf: c ?? b, stay: true, d: r.title ? stay(r.title) : "Hospital stay, no longer used by Medicare" }; C.push(o); for (const g of [root, a, b, c]) g?.codes.push(o); }
  /* A lone branch says nothing its parent does not. */
  const prune = (n) => { while (n.kids.length === 1) n.kids = n.kids[0].kids; for (const k of n.kids) { k.up = n; prune(k); } }; prune(root);
  const at = new Map(), last = (n) => n.id === NONE || n.id === "No RBCS Family" || (n.up?.id === STAY && !n.id), share = (n) => n.codes.filter((o) => o.n >= LISTS_MOST).length / n.codes.length;
  const walk = (n) => { at.set(n.key, n); n.codes.sort((x, y) => y.n - x.n || (x.code < y.code ? -1 : 1)); n.hist = new Uint32Array(77); for (const o of n.codes) n.hist[o.n]++; n.over = new Uint32Array(78); for (let i = 76; i >= 0; i--) n.over[i] = n.over[i + 1] + n.hist[i]; n.kids.sort((x, y) => last(x) - last(y) || share(y) - share(x) || y.codes.length - x.codes.length); n.kids.forEach(walk); }; walk(root);
  for (const o of C) while (!at.has(o.leaf.key)) o.leaf = o.leaf.up;
  /* One hospital can post several lists; the part each covers tells them apart. The owner is the one on the day the lists were read. */
  for (const l of lists) { const part = PART[l.id.slice(11)]; l.name = `${show(l.id)}${part ? `, ${part}` : ""}`; l.owner = show(rollup(l.id, "ownership", { on: "2026-12-15" })); }
  const size = new Map(); for (const l of lists) size.set(l.owner, (size.get(l.owner) ?? 0) + 1); for (const l of lists) l.sized = size.get(l.owner); for (const l of lists) { const e = entity(l.id); l.words = [short(l.id), ...(e?.said ?? []), ...former(l.id).map((f) => f.name), l.ccn, l.owner]; }
  const big = [...size.values()].sort((a, b) => b - a), ownersFor = (n) => { let left = n, k = 0; while (left > 0 && k < big.length) left -= big[k++]; return k; };
  return { C, by: new Map(C.map((o) => [o.code, o])), root, at, lists, later: later.map((l) => show(l.id)), unread: unread.n, owners: big.length, ownersFor };
}

/** What a code is, in words that may be shown: Medicare's description for a code with a letter, otherwise the family Medicare puts it in. */
const PLAINLY = Object.fromEntries(Object.values(TWIN));
export const whatIs = (o, long = false) => { if (o.stay && !long && PLAINLY[o.code]) return PLAINLY[o.code]; if (o.lost) return o.left ? `${LEFT[o.left.system] ?? "another kind of code"}, left out` : o.left === null ? "not found on these lists" : "looking"; if (o.d && (long || o.stay || o.d.length <= 46)) return o.d; if (!o.fam) return TOP[NONE]; return o.fam.id === "No RBCS Family" ? (o.sub.id === o.top.id ? o.top.name : o.sub.name) : o.fam.name; };
export const wordsOf = (o) => { const t = `${o.d ?? ""} ${o.brand ?? ""} ${o.stay ? "hospital stay drg inpatient" : ""} ${o.fam ? `${o.fam.id} ${o.fam.name} ${o.sub.name} ${o.top.name}` : ""}`.toLowerCase(); return Object.entries(PLAIN).reduce((s, [k, v]) => (t.includes(k) ? `${s} ${v}` : s), t); };
export const pct = (a, b) => { if (!b) return "0%"; const p = a / b * 100; return a === 0 ? "0%" : p < .5 ? "<1%" : a < b && p >= 99.5 ? ">99%" : `${Math.round(p)}%`; };
