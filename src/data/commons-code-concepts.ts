import historyTitles from "../../scripts/regional-data/hospital-payers/historical-ms-drg.json" with { type: "json" };
import historySources from "../../scripts/regional-data/hospital-payers/cms-history.json" with { type: "json" };
import sources from "../../scripts/regional-data/code-meanings/sources.json";
import icdSources from "../../scripts/regional-data/code-meanings/vocab_extra/sources-icd.json";
import groupSources from "../../scripts/regional-data/code-meanings/vocab_extra/sources-cms_groupers.json";
import licensedSources from "../../scripts/regional-data/code-meanings/vocab_extra/sources-licensed.json";
import { codeExample } from "./commons-code-examples";
import { ndcDirectoryNotice, ndcPackageName, rxnormNotice } from "./ndc-package-names";

/** The MS-DRG version in force since October 1, 2026. */
const currentGrouper = 44;

type Row = Record<string, unknown>;
type Link = { label: string; href: string };
type Fact = { label: string; value: string; note?: string };
type System = { name: string; fullName: string; scope: string; example: string; source: Link; owner?: string };

export const codeSystems: Record<string, System> = {
  CPT: { name: "CPT", fullName: "Current Procedural Terminology", scope: "Services performed by health professionals, such as office visits, tests and procedures.", example: "99213", owner: "American Medical Association",
    source: { label: "AMA CPT overview", href: "https://www.ama-assn.org/practice-management/cpt" } },
  HCPCS: { name: "HCPCS", fullName: "Healthcare Common Procedure Coding System, Level II", scope: "Drugs, medical equipment, ambulance services and other billable items and services.", example: "J9271",
    source: { label: "CMS Level II code files", href: "https://www.cms.gov/medicare/coding-billing/healthcare-common-procedure-system/quarterly-update" } },
  NDC: { name: "NDC", fullName: "National Drug Code", scope: "A marketed drug package, with segments for the labeler, product and package.", example: "00006302602",
    source: { label: "FDA National Drug Code Directory", href: "https://www.fda.gov/drugs/drug-approvals-and-databases/national-drug-code-directory" } },
  "MS-DRG": { name: "MS-DRG", fullName: "Medicare Severity Diagnosis Related Group", scope: "An acute hospital stay grouped by diagnoses, procedures and complicating conditions for Medicare payment.", example: "291",
    source: { label: "CMS MS-DRG definitions and software", href: "https://www.cms.gov/medicare/payment/prospective-payment-systems/acute-inpatient-pps/ms-drg-classifications-and-software" } },
  "APR-DRG": { name: "APR-DRG", fullName: "All Patient Refined Diagnosis Related Group", scope: "A hospital stay assigned to a clinical group and a separate severity-of-illness level.", example: "139-2", owner: "Solventum",
    source: { label: "Pennsylvania Medicaid inpatient payment tables", href: "https://www.pa.gov/agencies/dhs/resources/for-providers/ma-for-providers/regulations-handbooks-guides-manuals" } },
  ICD10CM: { name: "ICD-10-CM", fullName: "International Classification of Diseases, Clinical Modification", scope: "Diagnoses, symptoms and other reasons for care, arranged by condition and body system.", example: "F01.50",
    source: { label: "CDC diagnosis code browser", href: "https://icd10cmtool.cdc.gov/" } },
  ICD10PCS: { name: "ICD-10-PCS", fullName: "International Classification of Diseases, Procedure Coding System", scope: "Procedures performed during inpatient hospital stays, encoded by what was done and how.", example: "02YA0Z0",
    source: { label: "CMS diagnosis and procedure code files", href: "https://www.cms.gov/medicare/coding-billing/icd-10-codes" } },
  APC: { name: "APC", fullName: "Ambulatory Payment Classification", scope: "Similar hospital outpatient services grouped for Medicare payment.", example: "5162",
    source: { label: "CMS outpatient payment addenda", href: "https://www.cms.gov/medicare/payment/prospective-payment-systems/hospital-outpatient-pps/quarterly-addenda-updates" } },
  HIPPS: { name: "HIPPS", fullName: "Health Insurance Prospective Payment System", scope: "Payment classifications for post-acute care. The codes indexed here describe inpatient rehabilitation stays.", example: "A0101",
    source: { label: "CMS guide to HIPPS code structure", href: "https://www.cms.gov/Medicare/Medicare-Fee-for-Service-Payment/ProspMedicareFeeSvcPmtGen/downloads/hippsuses.pdf#page=12" } },
  "TRIS-DRG": { name: "TRICARE DRG", fullName: "TRICARE Diagnosis Related Group", scope: "An inpatient hospital stay grouped for the military health program’s payment schedule.", example: "291",
    source: { label: "TRICARE diagnosis related group payments", href: "https://www.health.mil/Military-Health-Topics/Access-Cost-Quality-and-Safety/TRICARE-Health-Plan/Rates-and-Reimbursement/Diagnosis-Related-Group-Weights" } },
  CDT: { name: "CDT", fullName: "Code on Dental Procedures and Nomenclature", scope: "Dental services, arranged in ranges for areas such as exams, restorative care and oral surgery.", example: "D0120", owner: "American Dental Association",
    source: { label: "ADA dental procedure codes", href: "https://www.ada.org/publications/cdt" } },
  RC: { name: "Revenue code", fullName: "Institutional revenue code", scope: "The department, accommodation or kind of charge reported on an institutional claim.", example: "0250", owner: "National Uniform Billing Committee",
    source: { label: "CMS institutional claim guide, field 42", href: "https://www.cms.gov/regulations-and-guidance/guidance/manuals/downloads/clm104c25.pdf" } },
};

const sourcePins = new Map([...sources.sources, ...icdSources, ...groupSources, ...licensedSources]
  .map(item => [item.id, item.url]));
const rbcsLink = { label: "CMS service classification (RBCS)", href: "https://data.cms.gov/provider-summary-by-type-of-service/provider-service-classifications/restructured-betos-classification-system" };
const irfLink = { label: "CMS rehabilitation weights and stay lengths", href: "https://www.cms.gov/medicare/payment/prospective-payment-systems/inpatient-rehabilitation/data-files" };
const cptRanges = { label: "CMS procedure code ranges", href: "https://www.cms.gov/outreach-and-education/mln/educational-tools/mln9018659-how-to-use-the-medicaid-ncci/ncci-medicaid/chapter-1_What-is-the-Medicaid-NCCI/" };
export const drugCrosswalkSource = { label: "CMS quarterly drug payment and crosswalk files", href: "https://www.cms.gov/medicare/payment/part-b-drugs/asp-pricing-files" };

const str = (value: unknown): string => typeof value === "string" ? value.trim() : "";
const row = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const entries = (value: unknown): Row[] => Array.isArray(value) ? value.map(row) : [];
const strings = (value: unknown): string[] => Array.isArray(value) ? value.map(str).filter(Boolean) : [];
const valueOf = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? String(value) : str(value);
export function latestCodePeriod(value: unknown) {
  const periods = row(value);
  const key = Object.keys(periods).sort((a, b) => b.localeCompare(a, "en", { numeric: true }))[0];
  return key ? { key, value: row(periods[key]) } : undefined;
}

const severityNames = ["", "Minor", "Moderate", "Major", "Extreme"];
const tierNames: Record<string, string> = {
  none: "No payment comorbidity tier", tier1: "High-cost comorbidity tier",
  tier2: "Medium-cost comorbidity tier", tier3: "Low-cost comorbidity tier",
};
const apcTypes: Record<string, string> = {
  F: "Corneal tissue and certain other items", G: "Drug or biological with temporary pass-through payment",
  H: "Device with temporary pass-through payment", J1: "Comprehensive payment for the primary outpatient service",
  J2: "Comprehensive payment for qualifying observation services", K: "Drug or biological paid separately",
  N: "Payment packaged with another service", P: "Partial hospitalization", R: "Blood or blood product",
  S: "Procedure paid separately without a multiple-procedure discount", T: "Procedure subject to a multiple-procedure discount",
  U: "Brachytherapy source", V: "Clinic or emergency visit",
};

const rbcsTerms: Record<string, string> = {
  "Evaluation and Management": "Visits and patient evaluation", "Office/Outpatient Services": "Office and outpatient visits",
  DME: "Durable medical equipment", "Medical/Surgical Supplies": "Medical and surgical supplies",
};
const numericCptFamilies = ["Anesthesia services", "Surgery involving the skin or soft tissue", "Surgery involving muscles, bones or joints",
  "Surgery involving the lungs, heart, blood vessels or lymphatic system", "Digestive system surgery",
  "Urinary, reproductive or maternity surgery", "Surgery involving hormones, nerves, eyes or ears",
  "Imaging or other radiology service", "Pathology or laboratory test", "Medical service or patient evaluation"];
function cptFamily(code: string) {
  if (/^\d{5}$/.test(code)) return numericCptFamilies[Number(code[0])] ?? "Professional service or procedure";
  if (/^\d{4}T$/.test(code)) return "Emerging service or technology";
  if (/^\d{4}U$/.test(code)) return "Laboratory test using a proprietary method";
  if (/^\d{4}M$/.test(code)) return "Laboratory algorithm using multiple measurements";
  if (/^\d{4}F$/.test(code)) return "Quality reporting measure";
  return "Professional service or procedure";
}
const readerRBCS = (value: unknown) => {
  const text = str(value);
  return rbcsTerms[text] ?? text.replaceAll(" / ", " and ").replaceAll("/", " and ");
};

function tidyTitle(title: string) {
  if (title && title === title.toUpperCase()) title = title[0] + title.slice(1).toLowerCase();
  return title.replace(/\bw\/\s*(mcc|cc)\b/gi, "with $1")
    .replace(/\bmcc\b/gi, "major complications or related conditions")
    .replace(/\bcc\b/gi, "complications or related conditions")
    .replace(/\becmo\b/gi, "ECMO")
    .replace(/\bhiv\b/gi, "HIV")
    .replace(/\bcopd\b/gi, "COPD");
}

function hippsTitle(description: string) {
  return description.replace(/\bM\s*([<>]=?)/g, "with a motor score $1")
    .replace(/\bC\s*([<>]=?)/g, "cognitive score $1")
    .replace(/\bA\s*([<>]=?)/g, "age $1")
    .replaceAll(">=", "at least ").replaceAll("<=", "at most ")
    .replaceAll(">", "over ").replaceAll("<", "under ").replace(/\s+/g, " ").trim();
}

export function publicIndexTitle(system: string, title: string) {
  return system === "HIPPS" ? hippsTitle(title.replace(/^IRF CMG \d+:\s*/, "").replace(/\s*\(comorbidity tier([123])\)$/, (_, tier) => ` (${tierNames["tier" + tier]})`))
    : system === "MS-DRG" || system === "TRIS-DRG" ? tidyTitle(title) : title;
}

function apcRate(body: Row) {
  const dates = row(body.calendar_years);
  const year = Object.keys(dates).sort().at(-1);
  const latest = year ? entries(dates[year]).sort((a, b) => str(a.effective).localeCompare(str(b.effective))).at(-1) : undefined;
  return latest;
}

export type CodeConcept = { title: string; scope: string; titleBasis?: string; officialTitle?: string; facts: Fact[]; sources: Link[]; notices?: string[] };
export function codeConcept(system: string, code: string, body: Row): CodeConcept {
  const vocabulary = codeSystems[system];
  const scope = vocabulary?.scope ?? "";
  const links: Link[] = [];
  const facts: Fact[] = [];
  function fact(label: string, value: string, note?: string) {
    if (value) facts.push({ label, value, note });
  }
  function pin(id: unknown, label: string) {
    const href = sourcePins.get(str(id));
    if (href) links.push({ label, href });
  }

  let title = "";
  let officialTitle: string | undefined;
  let titleBasis: string | undefined;
  let notices: string[] | undefined;
  const rbcs = row(body.rbcs);
  const editorial = body.label_source === "The Valley Desk" ? str(body.label) : "";
  if (system === "CPT") {
    const family = str(rbcs.family) === "No RBCS Family" ? "" : readerRBCS(rbcs.family);
    title = family || readerRBCS(rbcs.subcategory) || readerRBCS(rbcs.category);
    if (title) titleBasis = "CMS service grouping";
    if (!title) {
      title = cptFamily(code);
      titleBasis = "Code family";
      links.push(cptRanges);
    }
  } else if (system === "APR-DRG") {
    const severity = Number(body.severity ?? code.split("-")[1]);
    const grouper = str(body.drg) || code.split("-")[0] || "";
    const severityName = severityNames[severity] ?? "";
    title = editorial || "Inpatient stay group";
    titleBasis = editorial ? "Plain meaning by The Valley Desk · broad clinical grouping" : "Hospital stay classification";
    fact("Base group", grouper, str(body.mdc) ? `Major diagnostic category ${str(body.mdc)}` : undefined);
    if (severityName) fact("Severity of illness", `${severityName} · level ${severity} of 4`, "The last digit identifies the severity level within this group.");
    const versions = strings(body.versions);
    fact("Pennsylvania Medicaid tables", versions.map(v => `v${v}`).join(", "));
    pin(strings(body.sources).at(-1), `Pennsylvania Medicaid weight table${versions.length ? " v" + versions.at(-1) : ""}`);
  } else if (system === "HIPPS") {
    const period = latestCodePeriod(body.irf_fiscal_years);
    const description = str(period?.value.description);
    const tier = str(body.comorbidity_tier);
    title = description ? hippsTitle(description) : "Inpatient rehabilitation case";
    officialTitle = description;
    fact("Rehabilitation group", str(body.cmg), description && description !== title ? description : undefined);
    fact("Other conditions", tierNames[tier] ?? "", code.length === 5 ? `The first character is ${code[0]}. The next four identify the rehabilitation group.` : undefined);
    fact("CMS relative weight", valueOf(period?.value.relative_weight), period?.key);
    const stay = valueOf(period?.value.average_length_of_stay);
    if (stay) fact("Average stay in the CMS table", `${stay} days`, period?.key);
    links.push(irfLink);
  } else if (system === "MS-DRG" || system === "TRIS-DRG") {
    const latest = latestCodePeriod(body.versions ?? body.calendar_years);
    officialTitle = str(latest?.value.title);
    title = tidyTitle(officialTitle) || "Inpatient hospital stay group";
    const previous = !officialTitle && system === "MS-DRG" && Object.hasOwn(historyTitles, code)
      ? historyTitles[code as keyof typeof historyTitles] : undefined;
    if (previous) {
      officialTitle = previous.title;
      title = tidyTitle(previous.title);
      titleBasis = `Historical CMS definition for fiscal year ${previous.year}`;
      fact("Historical code", String(previous.year), "This definition predates the current payment tables. Check the filing year before comparing amounts.");
      links.push({ href: historySources[String(previous.year) as keyof typeof historySources].url, label: `CMS fiscal year ${previous.year} Table 5 (ZIP)` });
    }
    // Grouper version 44 is fiscal year 2027. A code whose newest version is older is no longer assigned.
    const version = system === "MS-DRG" ? Number(latest?.key) : NaN;
    if (Number.isInteger(version) && version < currentGrouper) fact("Retired", `After fiscal year ${version + 1983}`, `Version ${version} was its last. Hospitals may still list it.`);
    else if (system === "MS-DRG" && !latest && !previous) fact("Not in the current list", `CMS grouper version ${currentGrouper} has no such code`, "Hospitals may still list it from an earlier version.");
    const type = str(latest?.value.type);
    const category = str(latest?.value.mdc);
    fact("Case type", type === "SURG" ? "Surgical" : type === "MED" ? "Medical" : "", category ? `Major diagnostic category ${category}` : undefined);
    fact("Relative payment weight", valueOf(latest?.value.weight), latest ? system === "MS-DRG" ? `CMS grouper version ${latest.key}` : latest.key : undefined);
    const stay = valueOf(latest?.value.arithmetic_mean_los);
    if (stay) fact("Mean stay in the payment table", `${stay} days`, "Arithmetic mean");
    const short = valueOf(latest?.value.short_stay_threshold);
    if (short) fact("Short-stay threshold", `${short} days`);
    pin(system === "MS-DRG" && latest ? `ms-drg-v${latest.key}` : latest?.value.source, system === "MS-DRG" ? "CMS inpatient payment Table 5" : "TRICARE weights and thresholds");
  } else if (system === "ICD10CM" || system === "ICD10PCS") {
    officialTitle = str(body.description);
    title = officialTitle || (system === "ICD10CM" ? "Diagnosis or reason for care" : "Inpatient procedure");
    if (system === "ICD10CM") {
      const category = row(body.category);
      fact("Diagnosis family", str(category.title), str(category.code));
      fact("Block", str(row(body.block).title), str(row(body.block).range));
      fact("Chapter", str(row(body.chapter).title), str(row(body.chapter).range));
      if (body.billable_latest === false) fact("Code level", "Category heading", "The latest release requires a more specific code for billing.");
    } else {
      const table = row(body.table);
      fact("Procedure family", str(table.title), str(table.code));
      fact("Section", str(row(body.section).title), str(row(body.section).code));
      if (code.length === 7) fact("Code characters", code.split("").join(" · "),
        "The published table assigns meanings to each character. In medical and surgical codes these describe the section, body system, operation, body part, approach, device and qualifier.");
    }
    pin(body.source, "Published diagnosis or procedure release");
  } else if (system === "NDC") {
    const product = row(body.fda_product);
    const rxIngredients = entries(body.ingredients).map(item => str(item.name)).filter(Boolean);
    const ingredient = str(product.nonproprietaryname) || rxIngredients.join(", ");
    const brand = str(product.proprietaryname);
    const recovered = !brand && !ingredient ? ndcPackageName(code) : undefined;
    title = brand || ingredient || recovered?.name || "Drug package";
    titleBasis = recovered?.basis;
    notices = [];
    if (Object.keys(product).length) notices.push(ndcDirectoryNotice);
    if (recovered) {
      fact("Name evidence", recovered.basis, recovered.date);
      links.push({ label: recovered.label, href: recovered.href });
      if (recovered.notice && !notices.includes(recovered.notice)) notices.push(recovered.notice);
    }
    if (brand && ingredient && brand.toLowerCase() !== ingredient.toLowerCase()) fact("Ingredient", ingredient);
    fact("Labeler", str(product.labelername));
    fact("Dosage form", tidyTitle(str(product.dosageformname)), strings(product.routename).join(", ") || tidyTitle(str(product.routename)));
    if (/^\d{11}$/.test(code)) fact("NDC segments", `${code.slice(0,5)} · ${code.slice(5,9)} · ${code.slice(9)}`,
      "Labeler, product and package in the 11-digit billing format.");
    if (rxIngredients.length) {
      links.push({ label: "NLM RxNorm", href: "https://www.nlm.nih.gov/research/umls/rxnorm/index.html" });
      if (!notices.includes(rxnormNotice)) notices.push(rxnormNotice);
    }
  } else if (system === "HCPCS") {
    officialTitle = str(body.descriptor);
    title = officialTitle || readerRBCS(rbcs.family) || readerRBCS(rbcs.subcategory) || "Item or service";
    pin(body.source, "CMS quarterly Level II code file");
  } else if (system === "APC") {
    const rate = apcRate(body);
    const status = str(rate?.status_indicator);
    title = apcTypes[status] || "Outpatient payment group";
    if (apcTypes[status]) titleBasis = "Medicare payment category";
    if (status) fact("Payment status", status, apcTypes[status]);
    const amount = Number(rate?.payment_rate);
    if (Number.isFinite(amount)) fact("National payment rate", new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amount),
      str(rate?.effective) ? `Effective ${str(rate?.effective)} in the source table` : undefined);
    pin(body.source, "CMS Outpatient Prospective Payment System Pricer");
  } else if (system === "RC" || system === "CDT") {
    title = editorial || (system === "RC" ? "Institutional charge" : "Dental service");
    titleBasis = editorial ? "Plain meaning by The Valley Desk · broad service grouping" : undefined;
    fact(system === "RC" ? "Revenue code family" : "Dental code range", str(body.group) || str(body.range));
  }
  if (str(rbcs.id)) {
    const grouping = [...new Set([readerRBCS(rbcs.subcategory), readerRBCS(rbcs.category)].filter(Boolean))].join(" · ");
    fact("CMS service category", grouping, `RBCS ${str(rbcs.id)}`);
    links.push(rbcsLink);
  }
  const example = codeExample(system, code);
  if (example) {
    title = example.title;
    titleBasis = "Plain meaning by The Valley Desk";
    links.unshift(example.source);
  }
  if (vocabulary) links.push(vocabulary.source);
  return { title: title || "Billing code", scope, titleBasis, officialTitle, facts,
    sources: [...new Map(links.map(link => [link.href, link])).values()], notices };
}
