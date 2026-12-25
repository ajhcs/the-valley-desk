// What a paper can be filtered by. The record holds no field for question, setting or design, so each is read from the words
// of the title and the index terms, and the page always says which words were found. A paper that matches none has "no matching words": that says nothing about the paper.
export const ASK = {
  question: { name: "Question", any: "Any question", group: ["Health services and implementation", ["readmission", "staffing", "access", "disparities", "cost", "quality", "stay", "implementation"]], all: {
    readmission: ["Readmission", /\bre-?admi(?:ssions?|tted|t)\b/i],
    staffing: ["Staffing and workforce", /\bstaffing\b|\bworkforce\b|\bworkload\b|nurse-(?:to-)?patient ratio|\bburnout\b|personnel turnover|succession p(?:lan|ipeline)\w*|staff (?:shortage|turnover|retention)/i],
    access: ["Access to care", /health services accessibility|access to (?:health ?)?(?:care|services|treatment)|(?:health ?care|care) access\b|medically underserved|waiting lists?|wait times?/i],
    disparities: ["Disparities", /\bdisparit\w+|health (?:in)?equit\w+|\binequit\w+|social determinants/i],
    cost: ["Cost and coverage", /\bcosts?\b|cost-(?:benefit|effective\w*)|health (?:care )?expenditures|insurance|\bmedicare\b|\bmedicaid\b|reimbursement/i],
    quality: ["Quality and safety of care", /quality improvement|quality of health care|quality indicators|quality assurance|patient safety|medical errors|medication errors/i],
    stay: ["Length of stay and use of care", /length of stay|patient discharge|health ?care utili[sz]ation|utili[sz]ation review|emergency department visits/i],
    implementation: ["Implementation", /\bimplement(?:ation|ing|ed)\b|diffusion of innovation|guideline adherence/i] } },
  setting: { name: "Setting", any: "Any setting", all: {
    emergency: ["Emergency department", /emergency (?:service|department|room|medicine)/i],
    icu: ["Intensive care", /intensive care|critical care|\b[NP]?ICUs?\b/i],
    inpatient: ["Hospital, inpatient", /\binpatients?\b|\bhospitali[sz]ed\b|hospitals\b/i],
    primary: ["Primary care", /primary (?:health ?)?care|general practice|family practice|family medicine/i],
    outpatient: ["Outpatient", /\boutpatients?\b|ambulatory care|ambulatory surg/i],
    home: ["Nursing home, home care or hospice", /nursing homes?|home care|skilled nursing|long-term care|hospices?\b/i],
    tele: ["Telehealth", /tele(?:medicine|health)/i],
    school: ["Schools", /\bschools?\b(?! of)|school health/i] } },
  design: { name: "Design", any: "Any design", all: {
    trial: ["Trial", /\brandomi[sz]ed\b|double-blind|\bphase (?:[1-4]|I{1,3}V?)\b.*\b(?:trial|study)\b/i, ["clinical-trial-report"]],
    cohort: ["Cohort", /\bcohort\b|(?:retrospective|prospective|longitudinal|follow-up) stud(?:y|ies)|retrospective (?:analysis|review)/i],
    cross: ["Cross-sectional or survey", /cross-sectional|surveys?\b/i],
    control: ["Case-control", /case-control/i],
    qualitative: ["Qualitative", /\bqualitative\b|focus groups?|interviews as topic|\binterviews?\b/i],
    review: ["Review or meta-analysis", /systematic review|scoping review|meta-analys[ie]s/i, ["review"]],
    cases: ["Case report", /case report/i, ["case-report"]],
    simulation: ["Simulation or model", /computer simulation|\bsimulation (?:study|model)|decision analysis|cost-effectiveness analysis|markov/i] } },
};
export const ASKS = Object.keys(ASK), NONE = "none", TYPES = { article: "Article", review: "Review", "clinical-trial-report": "Clinical trial report", editorial: "Editorial", "case-report": "Case report", letter: "Letter", preprint: "Preprint", "conference-abstract": "Conference abstract", other: "Other", "dataset-paper": "Dataset paper" };
export const nameOf = (ask, id) => (id === NONE ? "No matching words" : ASK[ask].all[id]?.[0]);

/** Puts on a row what it matched and the words it matched by: row.tags.question = { readmission: "“Patient Readmission”, index term" }. */
export function tag(row) {
  const terms = row.terms ? row.terms.split("; ") : [];
  row.tags = Object.fromEntries(ASKS.map((ask) => [ask, Object.fromEntries(Object.entries(ASK[ask].all).flatMap(([id, [, words, types]]) => {
    const t = row.title.match(words)?.[0], k = terms.find((x) => words.test(x));
    return t ? [[id, `“${t}” in the title`]] : k ? [[id, `index term “${k}”`]] : types?.includes(row.type) ? [[id, `listed as ${TYPES[row.type].toLowerCase()}`]] : [];
  }))]));
  return row;
}
export const has = (row, ask, ids) => !ids.length || ids.some((id) => (id === NONE ? !Object.keys(row.tags[ask]).length : id in row.tags[ask]));
export const said = (row, ask) => Object.keys(row.tags[ask]).map((id) => nameOf(ask, id)).join("; ");
