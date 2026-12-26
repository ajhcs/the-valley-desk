// What each published result is about: whose stays, and what it says of them.
export const GROUPS = [
  { id: "hf", name: "Heart failure", title: "Heart failure stays", one: "heart failure" },
  { id: "pn", name: "Pneumonia", title: "Pneumonia stays", one: "pneumonia" },
  { id: "copd", name: "COPD", title: "COPD stays", one: "COPD" },
  { id: "ami", name: "Heart attack", title: "Heart attack stays", one: "heart attack" },
  { id: "cabg", name: "Bypass surgery", title: "Bypass surgery stays", one: "bypass surgery" },
  { id: "hk", name: "Hip or knee replacement", slim: "Hip or knee", title: "Hip or knee stays", one: "hip or knee replacement" },
  { id: "stk", name: "Stroke", title: "Stroke stays", one: "stroke" },
  { id: "sep", name: "Sepsis", title: "Sepsis stays", one: "sepsis" },
  { id: "surg", name: "Surgery", title: "Surgery stays", one: "surgery" },
  { id: "ob", name: "Childbirth", title: "Childbirth stays", one: "childbirth" },
  { id: "psy", name: "Psychiatric care", title: "Psychiatric stays", one: "psychiatric" },
  { id: "mcr", name: "Any Medicare stay", slim: "Any Medicare", title: "All Medicare stays", one: "all-Medicare" },
  { id: "all", name: "Any patient", title: "Stays of any kind", one: "any-patient" },
  { id: "svy", name: "Patient survey", title: "Surveyed stays", one: "patient survey" },
  { id: "ed", name: "Emergency visit", title: "Emergency visits", one: "emergency visit" },
  { id: "col", name: "Colonoscopy", title: "Colonoscopies", one: "colonoscopy" },
  { id: "out", name: "Outpatient surgery", title: "Outpatient surgery", one: "outpatient surgery" },
  { id: "onc", name: "Cancer care", title: "Cancer care", one: "cancer care" },
];
const MS = "Medicare stays", CASES = "cases", RET = "Readmitted within 30 days", PEN = "Excess readmission ratio", DIE = "Deaths within 30 days", BACK = "Days back in hospital per 100 stays";
// measure: [group, what it says, what was counted]
export const RESULTS = {
  "READM-30-HF-HRRP": ["hf", PEN, "discharges"], MORT_30_HF: ["hf", DIE, MS], READM_30_HF: ["hf", RET, MS], EDAC_30_HF: ["hf", BACK, MS],
  "READM-30-PN-HRRP": ["pn", PEN, "discharges"], MORT_30_PN: ["pn", DIE, MS], READM_30_PN: ["pn", RET, MS], EDAC_30_PN: ["pn", BACK, MS],
  "READM-30-COPD-HRRP": ["copd", PEN, "discharges"], MORT_30_COPD: ["copd", DIE, MS], READM_30_COPD: ["copd", RET, MS],
  "READM-30-AMI-HRRP": ["ami", PEN, "discharges"], MORT_30_AMI: ["ami", DIE, MS], READM_30_AMI: ["ami", RET, MS], EDAC_30_AMI: ["ami", BACK, MS], OP_40: ["ami", "Emergency treatment on time", CASES],
  "READM-30-CABG-HRRP": ["cabg", PEN, "discharges"], MORT_30_CABG: ["cabg", DIE, MS], READM_30_CABG: ["cabg", RET, MS],
  "READM-30-HIP-KNEE-HRRP": ["hk", PEN, "discharges"], COMP_HIP_KNEE: ["hk", "Serious complications", MS], READM_30_HIP_KNEE: ["hk", RET, MS],
  MORT_30_STK: ["stk", DIE, MS], OP_23: ["stk", "Head scan read on time", CASES], STK_02: ["stk", "Clot medicine at discharge", CASES], STK_03: ["stk", "Blood thinner for irregular heartbeat", CASES], STK_05: ["stk", "Clot medicine by day 2", CASES],
  SEP_1: ["sep", "All sepsis steps done", CASES], SEV_SEP_3HR: ["sep", "Severe sepsis, 3-hour steps", CASES], SEV_SEP_6HR: ["sep", "Severe sepsis, 6-hour steps", CASES], SEP_SH_3HR: ["sep", "Septic shock, 3-hour steps", CASES], SEP_SH_6HR: ["sep", "Septic shock, 6-hour steps", CASES],
  ISCMR: ["surg", "Deaths after surgery complications", MS], PSI_09: ["surg", "Bleeding after surgery", MS], PSI_10: ["surg", "Kidney injury needing dialysis", MS], PSI_11: ["surg", "Breathing failure after surgery", MS], PSI_12: ["surg", "Blood clots around surgery", MS], PSI_13: ["surg", "Sepsis after surgery", MS], PSI_14: ["surg", "Wound reopening", MS], PSI_15: ["surg", "Accidental cuts", MS],
  HAI_3_SIR: ["surg", "Infections after colon surgery", "operations"], HAI_4_SIR: ["surg", "Infections after hysterectomy", "operations"],
  PC_02: ["ob", "Cesarean births", "births"], PC_07a: ["ob", "Severe complications", "deliveries"], PC_07b: ["ob", "Severe complications beyond transfusion", "deliveries"],
  readm30ipf_rate: ["psy", RET, "stays"], medcont: ["psy", "Kept taking medication", CASES], faph7: ["psy", "Follow-up visit within 7 days", CASES], faph30: ["psy", "Follow-up visit within 30 days", CASES],
  hbips2_overall_rate_per_1000: ["psy", "Physical restraint", "patient days"], hbips3_overall_rate_per_1000: ["psy", "Seclusion", "patient days"], smd: ["psy", "Metabolic screening", CASES], sub2: ["psy", "Alcohol counseling offered", CASES], sub2a: ["psy", "Alcohol counseling given", CASES], sub3: ["psy", "Addiction treatment offered", CASES], sub3a: ["psy", "Addiction treatment given", CASES], tob3: ["psy", "Tobacco treatment offered", CASES], tob3a: ["psy", "Tobacco treatment given", CASES], tr1: ["psy", "Full record at discharge", CASES], imm2: ["psy", "Flu vaccination", CASES],
  Hybrid_HWM: ["mcr", "Deaths, whole hospital", MS], Hybrid_HWR: ["mcr", "Readmitted, whole hospital", MS], PSI_03: ["mcr", "Pressure sores", MS], PSI_06: ["mcr", "Collapsed lung", MS], PSI_08: ["mcr", "Falls with a fracture", MS], PSI_90: ["mcr", "Safety events combined", MS],
  HAI_1_SIR: ["all", "Bloodstream infections, central line", "line days"], HAI_2_SIR: ["all", "Urinary infections, catheter", "catheter days"], HAI_5_SIR: ["all", "MRSA in the blood", "patient days"], HAI_6_SIR: ["all", "C. difficile", "patient days"],
  SAFE_USE_OF_OPIOIDS: ["all", "Risky opioid combinations", CASES], VTE_1: ["all", "Clot prevention", CASES], VTE_2: ["all", "Clot prevention, intensive care", CASES],
  HH_AKI: ["all", "Kidney injury", CASES], HH_HYPER: ["all", "Very high blood sugar", CASES], HH_HYPO: ["all", "Very low blood sugar", CASES], HH_ORAE: ["all", "Opioid harm", CASES], HH_PI: ["all", "Pressure injury", CASES],
  H_COMP_1_A_P: ["svy", "Nurses always communicated well", "surveys"], H_COMP_2_A_P: ["svy", "Doctors always communicated well", "surveys"], H_COMP_3_A_P: ["svy", "Always got help quickly", "surveys"], H_COMP_5_A_P: ["svy", "Medicines always explained", "surveys"], H_COMP_6_Y_P: ["svy", "Told what to do at home", "surveys"], H_COMP_8_A_P: ["svy", "Always quiet and restful", "surveys"], H_COMP_9_A_P: ["svy", "Staff always worked together", "surveys"], H_CLEAN_HSP_A_P: ["svy", "Room always clean", "surveys"], H_HSP_RATING_9_10: ["svy", "Rated 9 or 10 of 10", "surveys"], H_RECMND_DY: ["svy", "Would definitely recommend", "surveys"],
  OP_22: ["ed", "Left without being seen", "visits"], OP_18a: ["ed", "Usual time, all patients", "visits"], OP_18b: ["ed", "Usual time, sent home", "visits"], OP_18c: ["ed", "Usual time, mental health", "visits"], OP_18d: ["ed", "Usual time before a transfer", "visits"],
  OP_29: ["col", "Right interval after a normal result", CASES], OP_32: ["col", "Hospital visits within 7 days", CASES],
  OP_36: ["out", "Hospital visits within 7 days", CASES],
  OP_35_ADM: ["onc", "Admitted within 30 days of chemotherapy", CASES], OP_35_ED: ["onc", "Emergency visit within 30 days of chemotherapy", CASES], "PCH-36": ["onc", RET, CASES], "PCH-42": ["onc", "Goals of care recorded", CASES],
};
export const MON = "January February March April May June July August September October November December".split(" ");
export const at = (iso) => +iso.slice(0, 4) * 12 + +iso.slice(5, 7) - 1;            // a month as one number
export const key = (m) => `${Math.floor(m / 12)}-${String(m % 12 + 1).padStart(2, "0")}`;
export const month = (m) => `${MON[m % 12]} ${Math.floor(m / 12)}`;
export const brief = (a, b, slim) => { const f = (m) => `${MON[m % 12].slice(0, 3)} ${slim ? `’${Math.floor(m / 12) % 100}` : Math.floor(m / 12)}`; return a === b ? f(a) : `${f(a)} to ${f(b)}`; };
export const span = (a, b) => (a === b ? month(a) : Math.floor(a / 12) === Math.floor(b / 12) ? `${MON[a % 12]} to ${month(b)}` : `${month(a)} to ${month(b)}`);
export const FIRST = 2021 * 12 + 6, LAST = 2026 * 12 + 10;                          // July 2021 to November 2026, when the files came out

const num = (x) => (x !== null && x !== undefined && /^-?[\d.]+$/.test(String(x).trim()) ? Number(x) : null);
/** One hospital's figure for one result, from the raw row. */
export function figureOf(r, days) {
  const d = typeof r.d === "string" ? JSON.parse(r.d) : r.d ?? {}, name = r.m.replace(/_rate$/, "").replace(/_overall_rate_per_1000$/, "_overall");
  const n = num(d.Denominator ?? d.Sample ?? d["Number of Discharges"] ?? d["Number of Completed Surveys"] ?? d["Total Cases"] ?? d[`${name}_denominator`] ?? d[`${name}_den`]) ?? days ?? null;
  const few = d["Number of Readmissions"] === "Too Few to Report", notes = [r.f ? String(r.f).replace(/[[\]"]/g, "") : ""].filter((x) => /\d/.test(x)).join("").replace(/,\s*/g, ", ");
  const low = num(d["Lower Estimate"] ?? d["Interval Lower Limit"] ?? d.low), high = num(d["Higher Estimate"] ?? d["Interval Upper Limit"] ?? d.high), back = [num(d["Number of Patients Returned"]), num(d["Number of Patients"])], than = [d["Compared to National"], d["Performance Category"], d.Category].find((x) => x && !/not (available|applicable)/i.test(x)) ?? "";
  return { v: !r.held && Number.isFinite(r.v) ? r.v : null, n, few, low, high, than, back: back.includes(null) ? null : back, why: r.held || /\b1\b/.test(notes) ? "few" : /\b7\b/.test(notes) ? "cases" : /\b12\b/.test(notes) ? "na" : /\b13\b/.test(notes) ? "calc" : "", notes, url: r.url, id: r.id, l: r.l, u: r.u ?? "" };
}
const fix = (v, d) => (Math.round(Number(`${v}e${d}`)) / 10 ** d).toFixed(d);
/** Why there is no figure, in the words used everywhere. Medicare's notes: 1 too few, 7 no cases, 12 does not apply, 13 cannot be calculated. */
export const LACK = { few: ["withheld", "too few to report"], cases: ["na", "no such cases"], na: ["na", "does not apply"], calc: ["unreported", "not calculated"], "": ["unreported", "not published"] };
/** Rates Medicare has moved for how sick the patients were, so the percent is not a share of the stays beside it. */
export const adjusted = (m) => /^(MORT_|READM_|COMP_HIP|Hybrid_|readm30ipf|PCH-36|OP_35|OP_32|ISCMR|PSI_(?!90))/.test(m);
/** The figure as printed everywhere: number and unit. */
export function say(m, f) {
  const { v, u } = f; if (v === null) return null;
  if (/HRRP$/.test(m)) return `${fix(v, 4)}× expected`; if (/^HAI/.test(m)) return `${fix(v, 2)}× predicted`;
  if (/^EDAC/.test(m)) return v ? `${fix(Math.abs(v), 1)} ${v < 0 ? "under" : "over"} expected` : "0.0, as expected"; if (m === "OP_32") return `${fix(v, 1)} per 1,000`; if (m === "OP_36") return `${fix(v, 1)}× expected`; if (/^OP_35|^PCH-36/.test(m)) return `${fix(v, 1)}%`; // the file gives the last four no unit of their own; Medicare's names for them do
  if (u === "percent" || u === "%") return `${/^(MORT|READM|COMP|Hybrid|readm|faph|medcont)/.test(m) ? fix(v, 1) : v}%`; // the others come out in whole percents
  if (u === "minutes") return `${v} minutes`;
  if (/eligible discharges/.test(u)) return `${fix(v, 2)} per 1,000`; if (/delivery/.test(u)) return `${v} per 10,000`; if (/hours per/.test(u)) return `${fix(v, 2)} per 1,000 hr`;
  if (/composite/.test(u)) return `score ${fix(v, 2)}`; return `${v} ${u || "(no unit given)"}`;
}
export const unitOf = (m, u) => `${unit(m, u)}${adjusted(m) ? ", risk-adjusted" : ""}`;
const unit = (m, u) => (/^EDAC/.test(m) ? "days per 100 stays, over (+) or under (-) expected" : m === "OP_32" ? "visits per 1,000 colonoscopies" : m === "OP_36" ? "times the expected number" : /^OP_35|^PCH-36/.test(m) ? "percent" : /HRRP$/.test(m) ? "times the expected rate" : /^HAI/.test(m) ? "times the predicted number" : u === "%" ? "percent" : u || "no unit given");
/** Rows of both hospitals, one per result that at least one of them publishes. */
export function join(raw, a, b) {
  const by = new Map(), days = new Map(), bare = (m) => (/^HAI_/.test(m) ? m.toUpperCase() : m);
  for (const r of raw) if (/_DOPC$/i.test(r.m) && typeof r.v === "number") days.set(`${r.h} ${r.m.toUpperCase().replace("DOPC", "SIR")}`, r.v);
  for (const r of raw) {
    const m = bare(r.m), what = RESULTS[m]; if (!what) continue;
    const row = by.get(m) ?? { id: m, g: what[0], name: what[1], count: what[2], a: at(r.s), b: at(r.e), s: r.s, e: r.e, of: {} }; by.set(m, row);
    const f = figureOf(r, days.get(`${r.h} ${m}`)), had = row.of[r.h]; if (!had || (had.v === null && f.v !== null) || (had.n === null && f.n !== null && f.v !== null)) row.of[r.h] = f;
  }
  const order = Object.keys(RESULTS), rows = [...by.values()].filter((r) => [a, b].some((h) => r.of[h] && r.of[h].v !== null));
  return rows.map((r) => ({ ...r, A: r.of[a] ?? null, B: r.of[b] ?? null })).sort((p, q) => p.a - q.a || p.b - q.b || order.indexOf(p.id) - order.indexOf(q.id));
}
