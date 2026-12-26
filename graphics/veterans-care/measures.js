/* Every measure the VA has listed since fiscal 2021, in plain words. The id stays the same when the VA rewords a measure, so its mark can travel between releases.
   [pattern in the VA's own label, id, name] */
const T = [
  [/^30-day Mortality-AMI/, "deaths-heart-attack", "Deaths in 30 days, heart attack"], [/^30-day Mortality-COPD/, "deaths-lung", "Deaths in 30 days, chronic lung disease"],
  [/^30-day Mortality-HF/, "deaths-heart-failure", "Deaths in 30 days, heart failure"], [/^30-day Mortality-PN/, "deaths-pneumonia", "Deaths in 30 days, pneumonia"],
  [/^30-day Excess Days.*AMI/, "days-heart-attack", "Extra hospital days, heart attack"], [/^30-day Excess Days.*HF/, "days-heart-failure", "Extra hospital days, heart failure"], [/^30-day Excess Days.*PN/, "days-pneumonia", "Extra hospital days, pneumonia"],
  [/^30-day Readmission-AMI/, "back-heart-attack", "Readmitted in 30 days, heart attack"], [/^30-day Readmission-COPD/, "back-lung", "Readmitted in 30 days, chronic lung disease"], [/^30-day Readmission-HF/, "back-heart-failure", "Readmitted in 30 days, heart failure"],
  [/^30-day Readmission-PN/, "back-pneumonia", "Readmitted in 30 days, pneumonia"], [/^30-day Readmission-HIP/, "back-hip-knee", "Readmitted in 30 days, hip or knee surgery"], [/^30-day Readmission ho/, "back-any", "Readmitted in 30 days, any cause"], [/^Hybrid/, "back-any-hybrid", "Readmitted in 30 days, any cause, hybrid"],
  [/^HAI-1-SIR/, "line-ratio", "Central line infections, ratio"], [/^HAI-CLABSI/, "line-rate", "Central line infections, rate"], [/^HAI-2-SIR/, "urine-ratio", "Urinary catheter infections, ratio"], [/^HAI-CAUTI/, "urine-rate", "Urinary catheter infections, rate"],
  [/^HAI-Clos/, "c-diff", "C. difficile infections"], [/^HAI-MRSA/, "mrsa", "MRSA infections"], [/^HIP-KNEE/, "hip-knee", "Complications, hip or knee surgery"],
  [/^PSI-3-/, "psi-3", "Pressure ulcers"], [/^PSI-4-/, "psi-4", "Deaths after treatable complications"], [/^PSI-6-/, "psi-6", "Collapsed lung from treatment"], [/^PSI-7-/, "psi-7", "Central venous catheter infections"], [/^PSI-8-In/, "psi-8", "Falls in hospital with hip fracture"], [/^PSI-8-/, "psi-8", "Hip fracture after surgery"],
  [/^PSI-9-Post/, "psi-9", "Bleeding or bruising after surgery"], [/^PSI-9-/, "psi-9", "Bleeding or bruising during surgery"], [/^PSI-10-Post/, "psi-10", "Kidney injury with dialysis after surgery"], [/^PSI-10-/, "psi-10", "Kidney or diabetic trouble after surgery"], [/^PSI-11-/, "psi-11", "Respiratory failure after surgery"],
  [/^PSI-12-/, "psi-12", "Blood clots after surgery"], [/^PSI-13-/, "psi-13", "Sepsis after surgery"], [/^PSI-14-/, "psi-14", "Wound reopened after surgery"], [/^PSI-15-/, "psi-15", "Accidental cut or tear in treatment"], [/^PSI-90-/, "psi-90", "Serious complications, combined score"],
  [/patient left without/, "left", "Left emergency without being seen"], [/stroke symp/, "scan", "Brain scan for stroke symptoms"], [/^ED-Median/, "wait", "Time in emergency before going home"],
  [/Communication about med/, "medicines", "Staff always explained medicines"], [/Communication with doc/, "doctors", "Doctors always communicated well"], [/Communication with nur/, "nurses", "Nurses always communicated well"], [/Receive +Response/, "help", "Always got help quickly"],
  [/^9-10/, "rating", "Rated the hospital 9 or 10"], [/^Definitely/, "recommend", "Would definitely recommend the hospital"], [/Clean\/Quiet/, "clean-quiet", "Clean and quiet, combined"], [/Always" Clean/, "clean", "Room always clean"], [/Always" Quiet/, "quiet", "Always quiet at night"],
  [/^Patient Given/, "discharge", "Given information for home"], [/^Patients "Strongly/, "understood", "Understood their care on leaving"], [/^Rating\/rec/, "rating-recommend", "Rating and recommending, combined"],
  [/^AMI Pts/, "beta-blocker", "Beta blocker kept up after heart attack"], [/^Alcohol Brief/, "alcohol-leaving", "Alcohol counseling offered at discharge"], [/^Alcohol Use/, "alcohol", "Alcohol counseling given or offered"], [/Colonscopy/, "colonoscopy", "Right interval after normal colonoscopy"],
  [/^BP </, "bp-140", "Blood pressure under 140/90"], [/^Breast/, "breast", "Breast cancer screening"], [/^Cervical/, "cervical", "Cervical cancer screening"], [/^Colorectal.*45/, "colorectal", "Colorectal cancer screening, 45 to 75"], [/^Colorectal/, "colorectal", "Colorectal cancer screening, 50 to 75"],
  [/^Controlling High/, "bp", "High blood pressure under control"], [/^Early Man/, "sepsis", "Sepsis care bundle completed"], [/^HbA1c/, "a1c", "Blood sugar poorly controlled or untested"], [/COVID/, "covid", "Staff vaccinated against COVID-19"], [/influenza/, "flu", "Staff vaccinated against flu"],
  [/Restraint/, "restraint", "Physical restraint"], [/seclusion/, "seclusion", "Seclusion"], [/^Kidney Health/, "kidney", "Kidney check with diabetes"], [/^Nephro/, "nephropathy", "Kidney screening with diabetes"], [/^Offered Med/, "quit-medicine", "Offered medicine to quit tobacco"], [/^Offered Ref/, "quit-referral", "Offered referral to quit tobacco"],
  [/^PHQ/, "depression", "Depression symptoms tracked"], [/^Pneumococcal/, "pneumococcal", "Pneumococcal vaccine, 66 and older"], [/^Provided With/, "quit-counsel", "Counseled to quit tobacco"], [/^Retinal/, "eyes", "Eye exam with diabetes, on time"],
  [/^Statin Therapy.*card/i, "statin-heart", "Statin prescribed, heart disease"], [/^Statin therapy.*diab/i, "statin-diabetes", "Statin prescribed, diabetes"], [/^Statin adh.*card/, "statin-taken-heart", "Statin taken as prescribed, heart disease"], [/^Statin adh.*diab/, "statin-taken-diabetes", "Statin taken as prescribed, diabetes"],
  [/^Tdap/, "tdap", "Tetanus and whooping cough vaccine"], [/^Tobacco.*Discharge/, "tobacco-leaving", "Tobacco treatment offered at discharge"], [/^Tobacco/, "tobacco", "Tobacco treatment given or offered"], [/^Zoster/, "shingles", "Shingles vaccine"],
];
export const bare = (label) => label.replace(/^[a-z]\. ?/, "").trim();
export function nameOf(label) { const l = bare(label), t = T.find(([re]) => re.test(l)); return t ? { id: t[1], name: t[2] } : { id: l.replace(/[^A-Za-z0-9]+/g, "-").toLowerCase(), name: l }; }

export const KINDS = [["Patient Experience", "experience", "Patient experience"], ["Acute care mortality and readmission", "deaths", "Deaths and readmissions"], ["Avoidable adverse events", "harm", "Infections and complications"], ["Performance measures", "care", "Recommended care"], ["Emergency Department Throughput", "emergency", "Emergency care"]];

const UNIT = { "%": "%", AdjRate: "risk-adjusted rate", Rate: "rate", Minutes: "minutes", P1000DD: "per 1,000 device days", P1000BD: "per 1,000 bed days", P10000BD: "per 10,000 bed days", P10000DD: "per 10,000 device days", "hours per 1000": "hours per 1,000", "events/1000": "events per 1,000" };
/** The VA gives the infection ratios, the combined score and the extra days a general unit; their own names say what they count. */
export const unitOf = (label, unit) => (/HAI-\d-SIR/.test(label) ? "observed ÷ expected" : /PSI-90/.test(label) ? "combined score" : /Excess Days/.test(label) ? "days per 100 discharges" : UNIT[unit] ?? unit);

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "07/21-06/24" -> [202107, 202406]; "2025" -> [202501, 202512]. */
export function span(t) { if (!t) return null; const y = /^(\d{4})$/.exec(t); if (y) return [+y[1] * 100 + 1, +y[1] * 100 + 12]; const m = /^(\d\d)\/(\d\d)-(\d\d)\/(\d\d)$/.exec(t); return m ? [(2000 + +m[2]) * 100 + +m[1], (2000 + +m[4]) * 100 + +m[3]] : null; }
/** The period of a record, "2021-07" to "2024-06". The VA prints it in the workbook from fiscal 2023, quarter 3; before that the dates come from the VA’s own list of measure dates. */
export const period = (a, b) => (a && b ? [+a.slice(0, 4) * 100 + +a.slice(5, 7), +b.slice(0, 4) * 100 + +b.slice(5, 7)] : null);
/** "VA Measure_Dates_FY21Q1.pdf (…)" -> "the VA’s list of measure dates, fiscal 2021, quarter 1" */
export const datedBy = (t) => { const m = /Measure_Dates_FY(\d\d)Q(\d)/.exec(t ?? ""); return m ? `VA list of measure dates, fiscal 20${m[1]}, quarter ${m[2]}` : /workbook/.test(t ?? "") ? "VA workbook" : null; };
export const month = (n) => `${MONTHS[n % 100 - 1]} ${Math.floor(n / 100)}`;
export const care = (s) => (s ? `${month(s[0])} to ${month(s[1])}` : "");
export const verdict = (v) => (!v || /not available/i.test(v) ? null : /too small/i.test(v) ? "small" : /better|fewer/i.test(v) ? "better" : /worse|more days/i.test(v) ? "worse" : /no different|average days/i.test(v) ? "same" : null);
