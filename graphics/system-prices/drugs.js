/* Drug names as people say them, made only from words in the data: the brand and generic name in Medicare's drug price file, spelled out
   where the file cuts a word short, and the public (HCPCS) description of the code, which tells twins apart by form, maker or dose.
   Vaccine codes have no description here that may be shown, so twins among them keep the file's own label. */
const curl = (t) => t.replaceAll("'", "’");

const NAME = {
  J1932: "Lanreotide, Cipla", J0882: "Aranesp, dialysis", Q5105: "Retacrit, dialysis", J7507: "Prograf, oral", J7525: "Prograf, IV", J2426: "Invega Sustenna", J0476: "Baclofen, intrathecal trial",
  P9047: "Albuked 25", P9046: "Albuked 25", P9045: "Albuked 5", P9041: "Albumin 5%", J7030: "Normal saline", J7040: "Normal saline", J7050: "Normal saline", J7060: "Dextrose 5%", J7070: "Dextrose 5%", J7042: "Dextrose 5% in saline",
  90747: "Engerix-B Adult, 90747", 90740: "Engerix-B Adult, 90740", 90746: "Engerix-B Adult", 90744: "Engerix-B Pediatric-Adolescent", 91304: "Novavax COVID", 91321: "Moderna COVID, 6 months to 11 years", 91319: "Pfizer COVID, 5 to 11 years",
  Q9967: "Iodixanol, 300 to 399 mg/mL iodine", Q9966: "Iodixanol, 200 to 299 mg/mL iodine", J3358: "Stelara, IV", J7517: "CellCept, oral", J7519: "CellCept, IV", J9073: "Cyclophosphamide, Dr. Reddy's", J9071: "Cyclophosphamide, AuroMedics", J8530: "Cyclophosphamide, oral",
  J7515: "Cyclosporine, oral", J7502: "Cyclosporine, oral", J7611: "Albuterol, concentrate", J9196: "Gemcitabine, Accord", J8700: "Temodar, oral", J9328: "Temodar, IV",
  J0872: "Daptomycin, Xellia, unrefrigerated", J0873: "Daptomycin, Xellia", J0877: "Daptomycin, Hospira", J0874: "Daptomycin, Baxter", J9294: "Pemetrexed, Hospira", J9297: "Pemetrexed, Sandoz", J2272: "Morphine, Fresenius Kabi", J2247: "Micafungin, Par",
  J0692: "Cefepime", J0701: "Cefepime, Baxter", J0703: "Cefepime, B. Braun", Q0162: "Ondansetron, oral", J1643: "Heparin, Pfizer", J1642: "Heparin flush", J0578: "Brixadi, over 7 days", J0136: "Acetaminophen, B. Braun", J0134: "Acetaminophen, Fresenius Kabi", J0137: "Acetaminophen, Hikma",
  J8610: "Methotrexate, oral", J0687: "Cefazolin, WG Critical Care", J0688: "Cefazolin, Hikma", J0689: "Cefazolin, Baxter", J2599: "Vasopressin, American Regent", J1921: "Labetalol, Hikma", J2184: "Meropenem, B. Braun", J2251: "Midazolam in 0.9% sodium chloride", J0737: "Clindamycin, Baxter", J1806: "Esmolol, WG Critical Care",
  J0613: "Calcium gluconate, WG Critical Care", J3480: "Potassium chloride", J2260: "Milrinone", J3420: "Vitamin B-12", J3415: "Vitamin B-6", J3430: "Vitamin K", J2002: "Lidocaine in dextrose", J2020: "Linezolid", J1450: "Fluconazole", J0743: "Imipenem and cilastatin", J2543: "Piperacillin and tazobactam", J0295: "Ampicillin and sulbactam", J7620: "Ipratropium and albuterol",
  J7518: "Mycophenolic acid", J0725: "Chorionic gonadotropin", J2792: "WinRho SDF", J3111: "Evenity", J0702: "Betamethasone", J1100: "Dexamethasone", J8540: "Dexamethasone, oral", J2919: "Methylprednisolone", J8501: "Aprepitant, oral", J7608: "Acetylcysteine, inhalation", J0289: "AmBisome", J8560: "Etoposide, oral", J2353: "Sandostatin LAR", J9030: "BCG", Q9958: "Cysto-Conray II", J0744: "Cipro, IV", J3465: "Vfend, IV", J2280: "Avelox, IV", J1836: "Metronidazole, IV", J2790: "HyperRHO", J1571: "HepaGam B", J7189: "NovoSeven RT", J7195: "BeneFIX", J3101: "TNKase", J1750: "INFeD", J2597: "DDAVP", J9050: "BiCNU", J0840: "CroFab", J1162: "DigiFab", A9576: "ProHance", A9577: "MultiHance", J1631: "Haldol Decanoate", J1566: "Carimune", J1611: "Glucagon, emergency kit", J1610: "GlucaGen", J2545: "NebuPent", J0850: "CytoGam", J1110: "D.H.E. 45",
};
const GENERIC = {
  J9144: "Daratumumab and hyaluronidase", J9358: "Trastuzumab deruxtecan", J0256: "Alpha-1 proteinase inhibitor", J9334: "Efgartigimod and hyaluronidase", J9316: "Pertuzumab, trastuzumab and hyaluronidase", J9356: "Trastuzumab and hyaluronidase", J9311: "Rituximab and hyaluronidase", J9298: "Nivolumab and relatlimab",
  Q2043: "Sipuleucel-T", J2353: "Octreotide", J0881: "Darbepoetin alfa", J0882: "Darbepoetin alfa", J7321: "Hyaluronate", J7326: "Hyaluronate", J7325: "Hylan G-F 20", J0741: "Cabotegravir and rilpivirine", J9030: "BCG live", J7336: "Capsaicin", J0850: "Cytomegalovirus immune globulin", J9153: "Daunorubicin and cytarabine", J3489: "Zoledronic acid", J1440: "Fecal microbiota",
  J7171: "ADAMTS13", J0840: "Crotalidae antivenin", J0841: "Crotalidae antivenin", J7511: "Antithymocyte globulin", Q9950: "Sulfur hexafluoride microspheres", J0714: "Ceftazidime and avibactam", J0695: "Ceftolozane and tazobactam", J2916: "Sodium ferric gluconate", J0742: "Imipenem, cilastatin and relebactam", J0558: "Penicillin G benzathine and procaine", Q2050: "Liposomal doxorubicin", J9021: "Asparaginase", Q9963: "Diatrizoate", J1817: "Insulin aspart",
  J1720: "Hydrocortisone", J1410: "Conjugated estrogens", J0702: "", J3420: "Cyanocobalamin", J3415: "Pyridoxine", J3430: "Phytonadione", J3480: "", J0222: "Patisiran", J7189: "Factor VIIa", J7195: "Factor IX", J7194: "Factor IX complex", J7175: "Factor X", J7198: "Anti-inhibitor coagulant", J7197: "Antithrombin III", J1575: "Immune globulin and hyaluronidase", J1670: "Tetanus immune globulin",
  J1836: "", J9205: "Liposomal irinotecan", J1212: "Dimethyl sulfoxide", J2280: "Moxifloxacin", J0744: "Ciprofloxacin", J7120: "", J0834: "Cosyntropin", J1943: "Aripiprazole lauroxil", J3473: "Hyaluronidase", J0780: "", J0597: "C1 esterase inhibitor", J2315: "Naltrexone", J2794: "Risperidone", J0586: "Botulinum toxin A", J0585: "Botulinum toxin A", J0588: "Botulinum toxin A", J0587: "Botulinum toxin B", J1571: "Hepatitis B immune globulin", 90371: "Hepatitis B immune globulin", 90375: "Rabies immune globulin", 90377: "Rabies immune globulin", 90715: "Diphtheria, pertussis and tetanus vaccine", 90714: "Tetanus and diphtheria vaccine", 90675: "Rabies vaccine", 90632: "Hepatitis A vaccine", J1740: "Ibandronate", J3032: "Eptinezumab",
};
const many = (text, ids) => { for (const id of ids.split(" ")) GENERIC[id] = text; };
many("Immune globulin", "J1569 J1561 J1459 J1559 J1568 J1555 J1556 J1566 J1558 J1551 J1557 J1460"); many("COVID vaccine", "91320 91322 91304 91321 91319"); many("Flu vaccine", "90662 90653 90673 90661 90656 90658 90657");
many("Pneumococcal vaccine", "90677 90732"); many("Hepatitis B vaccine", "90747 90740 90746 90744"); many("Factor VIII", "J7214 J7192 J7209 J7211 J7185"); many("Antihemophilic factor and von Willebrand factor", "J7187 J7183 J7186"); many("Rho(D) immune globulin", "J2792 J2790 J2791"); many("Albumin", "P9047 P9046 P9045 P9041"); many("", "J7030 J7040 J7050 J7060 J7070 J7042");

const SALT = /[ ,]+(HCL|sulfate|(di|tri)?sodium|mesylate|acetate|citrate|(di)?phosphate|tartrate|tromethamine|calcium|(di)?meglumine|di-hydrochloride|dihydrochloride|lactobionate|edisylate|bromide|microspheres|palmitate|pamoate|kit|isethionate|sulfate tosylate|fosamil|lactate|porcine)$/i, KEEP = /^(magnesium|calcium|potassium|sodium|ferric|arsenic|ethanol)/i;
const bare = (t) => { let a = t.replace(/\/PF$/i, "").replace(/-[a-z]{4}$/i, "").trim(), b; if (KEEP.test(a)) return a; while ((b = a.replace(SALT, "")) !== a) a = b; return a; };
const plain = (t) => bare(t).toLowerCase().replace(/^./, (c) => c.toUpperCase()).replace(/\b(penicillin|amphotericin) ([a-z])\b/i, (_, a, b) => `${a} ${b.toUpperCase()}`);
/** Undo capitals the source put in the middle of a word, and give brand suffixes theirs back. */
const brandly = (t) => t.replace(/\s*\([A-Z]?\d{4,5}\)/, "").replace(/\s*\(eua\)|eua$/i, "").replace(/(?<=[a-z])I(?=[a-z])/g, "i").replace(/^([A-Z])([A-Z])(?=[a-z])/, (_, a, b) => a + b.toLowerCase()).replace(/\b(Xr|Hd|Lar)\b/g, (m) => m.toUpperCase()).replace(/ -/g, "-").replace(/\s+/g, " ").trim();

export function drugName(d) {
  const brand = brandly(d.brand ?? ""), own = brandly(d.generic ?? ""), same = !brand || bare(brand).toLowerCase() === bare(own).toLowerCase() || SALT.test(brand);
  const name = NAME[d.drug] ?? (same ? plain(brand || own) : brand), generic = GENERIC[d.drug] ?? plain(own);
  return { name: curl(name), brand: d.brand ?? "", label: d.generic ?? "", generic: generic.toLowerCase().includes(name.toLowerCase().split(/[ ,]/)[0]) || name.toLowerCase().includes(generic.toLowerCase()) ? "" : curl(generic) };
}

/* ---------- the amount one price buys ---------- */
const units = { mg: "mg", mcg: "mcg", gm: "g", ml: "mL", cc: "mL", meq: "mEq", unit: "unit", units: "unit", iu: "IU", pfu: "PFU" }, num = (n) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });
export function amount(t, id) {
  if (!t || id === "J0578" || /cells|dose|infusion/i.test(t)) return { text: "1 dose" };
  if (/per vial|\bea\b/i.test(t)) return { text: "1 vial" }; if (/per factor|I\.U\./i.test(t)) return { n: 1, u: "IU" };
  t = t.replace(/\u00a0/g, " ").replace(/\(.*$/, "").trim(); if (/million PFU/i.test(t)) return { text: "1 million PFU" }; if (/sq cm/i.test(t)) return { text: "1 cm²" };
  const parts = [...t.matchAll(/([\d,]*\.?\d+)\s*(mg|mcg|gm|ml|cc|meq|usp unit|units|unit|iu)\b/gi)].map((m) => ({ n: +m[1].replaceAll(",", ""), u: units[m[2].toLowerCase().replace("usp ", "")] }));
  if (!parts.length) return { text: t.toLowerCase() }; if (parts.length > 1) return { text: parts.map(spell).join(" and ").replace(/^(\S+ \S+) and (\S+ \S+) and/, "$1, $2 and") };
  return /^greater/i.test(t) ? { text: `over ${spell(parts[0])}` } : /^(less|up to)/i.test(t) ? { text: `up to ${spell(parts[0])}` } : parts[0];
}
export function spell(a) {
  if (a.text) return a.text; let { n, u } = a; if (u === "mcg" && n >= 1000) { n /= 1000; u = "mg"; } if (u === "mg" && n >= 1000) { n /= 1000; u = "g"; } if (u === "mL" && n >= 1000) { n /= 1000; u = "L"; }
  return `${num(n)} ${u === "unit" && n !== 1 ? "units" : u}`;
}
