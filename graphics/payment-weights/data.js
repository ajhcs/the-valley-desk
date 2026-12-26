// Medicare's published codes, folded back into kinds of stay: one kind, up to three payments.
import { q } from "../shared/page.js";

const TABLE = (f) => `https://www.cms.gov/files/zip/${f}-table-5.zip`;
export const YEARS = { 2025: { v: 42, span: "October 2024 to September 2025", url: TABLE("fy-2025-ipps-final-rule") }, 2026: { v: 43, span: "October 2025 to September 2026", url: TABLE("fy2026-ipps-fr") }, 2027: { v: 44, span: "October 2026 to September 2027", url: TABLE("fy2027-ipps-fr") } };
/* Medicare's body systems. [in full, on the drawing] */
export const SYSTEMS = { "01": ["Brain and nerves", "Brain"], "02": ["Eyes", "Eyes"], "03": ["Ear, nose, mouth and throat", "Throat"], "04": ["Lungs and breathing", "Lungs"], "05": ["Heart and circulation", "Heart and circulation"], "06": ["Digestion", "Digestion"], "07": ["Liver, gallbladder and pancreas", "Liver"], "08": ["Bones, joints and muscles", "Bones and joints"], "09": ["Skin and breast", "Skin"], 10: ["Hormones, nutrition and metabolism", "Hormones"], 11: ["Kidneys and urinary tract", "Kidneys"], 12: ["Male reproductive system", "Male"], 13: ["Female reproductive system", "Female"], 14: ["Pregnancy and childbirth", "Birth"], 15: ["Newborns", "Newborn"], 16: ["Blood and immune system", "Blood"], 17: ["Blood cancers and other tumors", "Blood cancer"], 18: ["Infections", "Infection"], 19: ["Mental illness", "Mental illness"], 20: ["Alcohol and drug use", "Drug use"], 21: ["Injuries, poisoning and drug effects", "Injury"], 22: ["Burns", "Burns"], 23: ["Rehabilitation, aftercare and symptoms", "Rehab, aftercare"], 24: ["Several major injuries", "Trauma"], 25: ["HIV", "HIV"], PRE: ["Transplants and long breathing support", "Transplant"], none: ["Surgery unrelated to the main illness", "Unrelated surgery"] };
/* From the head down, then what is not one organ. Small groups stand beside larger ones they belong with, so that each has room for its name. */
export const ORDER = ["01", "19", "20", "02", "03", "04", "05", "06", "07", "08", "09", "22", "21", "24", "10", "11", "12", "13", "14", "15", "16", "17", "18", "25", "23", "PRE", "none"];

/* Names people use, for the kinds most often looked up. Everything else is Medicare's own title in sentence case. */
const NAMED = { "SEPTICEMIA OR SEVERE SEPSIS WITHOUT MV >96 HOURS": ["Sepsis, 96 hours or less on a ventilator", "Sepsis"], "SEPTICEMIA OR SEVERE SEPSIS WITH MV >96 HOURS": ["Sepsis, over 96 hours on a ventilator", "Sepsis, long ventilation"], "ACUTE MYOCARDIAL INFARCTION, DISCHARGED ALIVE": ["Heart attack, discharged alive", "Heart attack"], "ACUTE MYOCARDIAL INFARCTION, EXPIRED": ["Heart attack, died in the hospital", "Heart attack, died"], "INTRACRANIAL HEMORRHAGE OR CEREBRAL INFARCTION": ["Stroke (bleeding in the skull or cerebral infarction)", "Stroke"], "SIMPLE PNEUMONIA AND PLEURISY": ["Simple pneumonia and pleurisy", "Simple pneumonia"], "LYMPHOMA AND LEUKEMIA WITH MAJOR O.R. PROCEDURES": ["Lymphoma and leukemia with major surgery", "Lymphoma and leukemia, major surgery"], "RENAL FAILURE": ["Kidney failure", "Kidney failure"], "HEART FAILURE AND SHOCK": ["Heart failure and shock", "Heart failure"], "MAJOR HIP AND KNEE JOINT REPLACEMENT OR REATTACHMENT OF LOWER EXTREMITY": ["Major hip and knee replacement or lower limb reattachment", "Hip or knee replacement"] };
const FIX = [[/MV >96 HOURS/g, "more than 96 hours on a ventilator"], [/VENTILATOR SUPPORT >96 HOURS/g, "more than 96 hours on a ventilator"], [/VENTILATOR SUPPORT <=96 HOURS/g, "96 hours or less on a ventilator"], [/\bO\.R\. PROCEDURES/g, "operating room procedures"], [/\bCNS\b/g, "central nervous system"], [/\bCVA\b/g, "stroke"], [/\bAICD\b/g, "implanted defibrillator"], [/\bTPA\b/g, "clot-dissolving drug"], [/\bEXCEPT AMI\b/g, "except heart attack"], [/\bURI\b/g, "upper respiratory infection"], [/\bPTCA\b/g, "balloon angioplasty"], [/\bC\.D\.E\./g, "bile duct exploration"], [/ >1 HOUR/g, " over 1 hour"], [/ <1 HOUR/g, " under 1 hour"], [/4\+ ARTERIES\/INTRALUMINAL DEVICES/g, "four or more arteries or stents"], [/\bLEFT AMA\b/g, "left against medical advice"], [/\bD&C\b/g, "surgical emptying of the uterus"], [/\bAND\/OR\b/g, "or"], [/ CHIMERIC ANTIGEN RECEPTOR \(CAR\) T-CELL/g, "CAR T-cell"], [/CHIMERIC ANTIGEN RECEPTOR \(CAR\) T-CELL/g, "CAR T-cell"]];
export const words = (t) => { let x = t; const kept = []; for (const [a, b] of FIX) x = x.replace(a, () => `\u0001${kept.push(b) - 1}\u0002`); x = x.toLowerCase().replace(/\bhiv\b/g, "HIV").replace(/\becmo\b/g, "ECMO").replace(/\u0001(\d+)\u0002/g, (_, i) => kept[i]); return x[0].toUpperCase() + x.slice(1); };
const low = (t) => (/^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
/** A long name up to where it turns to its conditions. Always whole words; the figures above give the full name. */
const brief = (n) => { const p = n.split(/,? (?=(?:with|without|for|except)\b)/); return p[0].length >= 8 ? p[0] : n; };
/* What else people call things, so that a search for a stroke finds one. */
const ALSO = [[/MYOCARDIAL INFARCTION/, "heart attack ami mi"], [/CEREBRAL INFARCTION|PRECEREBRAL/, "stroke cva"], [/TRANSIENT ISCHEMIA/, "tia mini-stroke"], [/PULMONARY DISEASE/, "copd emphysema"], [/RENAL|KIDNEY/, "kidney renal"], [/SEPTICEMIA/, "sepsis septic blood infection"], [/HIP AND FEMUR|FRACTURES OF HIP/, "broken hip fracture"], [/CORONARY BYPASS/, "cabg heart bypass"], [/PERCUTANEOUS C/, "pci stent angioplasty"], [/ARRHYTHMIA/, "atrial fibrillation irregular heartbeat"], [/G\.I\.|GASTROINTESTINAL/, "gi stomach bowel bleed"], [/CESAREAN/, "c-section birth"], [/VAGINAL DELIVERY/, "birth childbirth"], [/MALIGNAN|NEOPLAS/, "cancer tumor"], [/HEART FAILURE/, "chf"], [/DIABETES/, "diabetic"], [/JOINT REPLACEMENT/, "knee hip replacement"], [/CELLULITIS/, "skin infection"], [/URINARY TRACT INFECTIONS/, "uti"]];

const SUFFIX = /^(.*?)(?:,? (WITHOUT CC\/MCC|WITHOUT MCC|WITH CC\/MCC|WITH MCC|WITH CC))(?: OR (.*))?$/, MERGE = { "CHEMOTHERAPY WITH ACUTE LEUKEMIA AS SECONDARY DIAGNOSIS OR WITH HIGH DOSE CHEMOTHERAPY AGENT": "CHEMOTHERAPY WITH ACUTE LEUKEMIA AS SECONDARY DIAGNOSIS" };
/** kinds: 3 three payments, m only a major complication pays more, e either pays the same extra, 1 one payment. */
function fold(rows, v) {
  const by = new Map(), out = [];
  for (const r of rows) {
    const t = r[`t${v}`], w = r[`w${v}`], m = r[`m${v}`] || "none"; if (!t || !(w > 0)) continue;
    const x = t.match(SUFFIX), raw = x ? MERGE[x[1]] ?? x[1] : t, key = `${m}|${raw}`;
    if (!x && / AND MCC$/.test(t)) { out.push({ code: r.code, title: t }); continue; }
    if (!by.has(key)) by.set(key, { sys: m, raw, at: {} }); by.get(key).at[x ? x[2] : "ONE"] = { code: r.code, w, title: t, also: x?.[3] ?? "", files: r.files };
  }
  const kinds = [];
  for (const f of by.values()) {
    const g = f.at; let n, c, j, kind;
    if (g.ONE) n = c = j = g.ONE;
    else if (g["WITHOUT CC/MCC"] && g["WITH CC/MCC"]) { n = g["WITHOUT CC/MCC"]; c = j = g["WITH CC/MCC"]; }
    else if (g["WITHOUT MCC"] && g["WITH MCC"]) { n = c = g["WITHOUT MCC"]; j = g["WITH MCC"]; }
    else if (g["WITHOUT CC/MCC"] && g["WITH CC"] && g["WITH MCC"]) { n = g["WITHOUT CC/MCC"]; c = g["WITH CC"]; j = g["WITH MCC"]; }
    else { out.push(...Object.values(g)); continue; }
    // Medicare sometimes gives two levels one weight. What counts here is what is paid, not how many codes there are.
    kind = c.w === n.w ? (j.w === n.w ? "1" : "m") : j.w === c.w ? "e" : "3";
    const codes = [...new Set([n, c, j])], name = NAMED[f.raw]?.[0] ?? words(f.raw);
    kinds.push({ id: codes.map((k) => k.code).sort()[0], sys: SYSTEMS[f.sys] ? f.sys : "none", raw: f.raw, name, short: NAMED[f.raw]?.[1] ?? brief(name), kind, none: n.w, cc: c.w, mcc: j.w, p: c.w / n.w, r: j.w / n.w, codes, at: { none: n, cc: c, mcc: j }, also: [["cc", c], ["mcc", j]].filter(([l, o]) => o.also && !(l === "mcc" && o === c)).map(([l, o]) => ({ level: l, code: o.code, text: low(words(o.also)) })), words: [f.raw, ...codes.map((k) => k.code), SYSTEMS[f.sys]?.[0] ?? "", ...ALSO.filter(([e]) => e.test(f.raw)).map((a) => a[1])].join(" ").toLowerCase() });
  }
  kinds.sort((a, b) => ORDER.indexOf(a.sys) - ORDER.indexOf(b.sys) || (a.id < b.id ? -1 : 1));
  return { kinds, out, codes: kinds.reduce((s, k) => s + k.codes.length, 0), byId: new Map(kinds.map((k) => [k.id, k])) };
}
export async function load() { const rows = await q("groups"); return Object.fromEntries(Object.entries(YEARS).map(([y, { v }]) => [y, fold(rows, v)])); }
/** Best match first: the name begins with it, a word of the name does, then anything a person might call it. */
export function look(kinds, text) {
  const w = text.toLowerCase().trim().split(/\s+/).filter(Boolean); if (!w.length) return kinds;
  const score = (k) => { const n = k.name.toLowerCase(), all = `${n} ${k.words}`; if (!w.every((x) => all.includes(x))) return -1; const t = w.join(" "); return (n.startsWith(t) ? 8 : 0) + (k.short.toLowerCase() === t ? 6 : 0) + (new RegExp(`\\b${t.replace(/[^\w ]/g, ".")}`).test(all) ? 3 : 0) + (w.every((x) => n.includes(x)) ? 2 : 0) + (k.kind === "3" ? .5 : 0) - n.length / 400; };
  return kinds.map((k) => [score(k), k]).filter(([s]) => s >= 0).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
}
