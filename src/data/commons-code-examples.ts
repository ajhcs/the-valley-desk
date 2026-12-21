/** Desk wording for observed codes, verified against public references. The
 * references may link to restricted codebooks. The overlay carries no codebook
 * descriptors and does not establish that a code is active or billable. */
type Example = {
  title: string;
  words?: string;
  source: { label: string; href: string };
};
const visits = { label: "CMS Geo AHEAD reference tables", href: "https://www.cms.gov/priorities/innovation/files/geo-ahead-tech-specs-v1.pdf#page=75" };
const imaging = { label: "CMS plain-language service examples", href: "https://www.cms.gov/cciio/resources/regulations-and-guidance/downloads/cms-transparency-in-coverage-9915f.pdf#page=100" };
const infusion = { label: "CMS coding manual, injections and infusions", href: "https://www.cms.gov/files/document/11-chapter11-ncci-medicare-policy-manual-2025finalcleanpdf.pdf#page=3" };
const colon = { label: "CMS plain-language digestive procedure examples", href: "https://www.cms.gov/cciio/resources/regulations-and-guidance/downloads/cms-transparency-in-coverage-9915f.pdf#page=97" };
const labs = { label: "CMS plain-language lab test examples", href: "https://www.cms.gov/cciio/resources/regulations-and-guidance/downloads/cms-transparency-in-coverage-9915f.pdf#page=104" };
const rehab = { label: "CMS plain-language therapy examples", href: "https://www.cms.gov/cciio/resources/regulations-and-guidance/downloads/cms-transparency-in-coverage-9915f.pdf#page=113" };
const joint = { label: "CMS hip and knee joint replacement measure", href: "https://www.cms.gov/files/document/draft-technical-report.pdf#page=68" };
const dental = { label: "Iowa dental program examples", href: "https://www.medicaid.gov/medicaid/section-1115-demonstrations/downloads/ia-wllns-pln-cms-accptd-summatv-eval-rprt.pdf#page=12" };
const pa = { label: "Pennsylvania Medicaid inpatient grouper v43", href: "https://www.pa.gov/content/dam/copapwp-pagov/en/dhs/documents/docs/for-providers/documents/regulations-handbooks-guides-manuals/pa-v43-relative-weights-to-pa.pdf#page=4" };
const outpatient = { label: "American Academy of Otolaryngology summary of the CMS rule", href: "https://www.entnet.org/news/cms-releases-cy-2026-hopps-asc-final-rule/" };

export const codeExamples: Record<string, Example> = {
  "CPT:99213": { title: "Office visit for a returning patient, low complexity", words: "appointment outpatient follow-up primary care evaluation", source: visits },
  "CPT:99214": { title: "Office visit for a returning patient, moderate complexity", words: "appointment outpatient follow-up primary care evaluation", source: visits },
  "CPT:99215": { title: "Office visit for a returning patient, high complexity", words: "appointment outpatient follow-up primary care evaluation", source: visits },
  "CPT:96413": { title: "Starting a chemotherapy infusion into a vein", words: "IV intravenous administration oncology cancer treatment first hour", source: infusion },
  "CPT:71045": { title: "One X-ray image of the chest", words: "chest x-ray radiograph lung single view", source: imaging },
  "CPT:71046": { title: "Two X-ray images of the chest", words: "chest x-ray radiograph lung two view", source: imaging },
  "CPT:71047": { title: "Three X-ray images of the chest", words: "chest x-ray radiograph lung three view", source: imaging },
  "CPT:71048": { title: "At least four X-ray images of the chest", words: "chest x-ray radiograph lung four view", source: imaging },
  "CPT:70450": { title: "CT of the head without contrast dye", words: "computed tomography cat scan brain", source: imaging },
  "CPT:70486": { title: "CT of the face and jaw without contrast dye", words: "computed tomography cat scan maxillofacial", source: imaging },
  "CPT:70491": { title: "CT of the neck’s soft tissues with contrast dye", words: "computed tomography cat scan neck", source: imaging },
  "CPT:70551": { title: "Brain MRI without contrast dye", words: "magnetic resonance imaging head scan", source: imaging },
  "CPT:70553": { title: "Brain MRI before and after contrast dye", words: "magnetic resonance imaging head scan", source: imaging },
  "CPT:71250": { title: "CT of the chest without contrast dye", words: "computed tomography cat scan thorax lung", source: imaging },
  "CPT:71260": { title: "CT of the chest with contrast dye", words: "computed tomography cat scan thorax lung", source: imaging },
  "CPT:64721": { title: "Surgery to release pressure in the carpal tunnel", words: "wrist median nerve nerve decompression", source: imaging },
  "CPT:66984": { title: "Cataract removal with a replacement lens", words: "eye surgery intraocular lens", source: imaging },
  "CPT:67028": { title: "Medication injection into the eye", words: "intravitreal injection ophthalmology", source: imaging },
  "CPT:69210": { title: "Instrument removal of built-up earwax", words: "cerumen ears wax obstruction otolaryngology", source: imaging },
  "CPT:69436": { title: "Surgery to place ear drainage tubes", words: "tympanostomy tube insertion", source: imaging },
  "CPT:27130": { title: "Replacement of the entire hip joint", words: "hip arthroplasty total joint replacement implant orthopedics", source: joint },
  "CPT:27446": { title: "Replacement of one compartment of the knee", words: "partial knee arthroplasty joint replacement implant orthopedics", source: joint },
  "CPT:27447": { title: "Replacement of the entire knee joint", words: "knee arthroplasty total joint replacement implant orthopedics", source: joint },
  "CPT:43235": { title: "Camera examination of the upper digestive tract", words: "upper endoscopy stomach esophagus EGD gastroscopy", source: colon },
  "CPT:43239": { title: "Upper digestive tract endoscopy with tissue sampling", words: "biopsy stomach esophagus EGD gastroscopy", source: colon },
  "CPT:45378": { title: "Camera examination of the colon", words: "colonoscopy diagnostic colon bowel endoscopy", source: colon },
  "CPT:45380": { title: "Colonoscopy with a tissue sample", words: "colon biopsy bowel endoscopy", source: colon },
  "CPT:45385": { title: "Colonoscopy with removal of a growth using a snare", words: "colon polyp polypectomy bowel endoscopy", source: colon },
  "CPT:80048": { title: "Basic blood chemistry panel", words: "BMP metabolic electrolytes glucose lab test", source: labs },
  "CPT:80053": { title: "Expanded blood chemistry panel", words: "CMP comprehensive metabolic electrolytes glucose liver kidney lab test", source: labs },
  "CPT:80061": { title: "Blood test for cholesterol and other fats", words: "lipid panel triglycerides HDL LDL lab test", source: labs },
  "CPT:81025": { title: "Pregnancy test using a urine sample", words: "urine human chorionic gonadotropin hCG lab test", source: labs },
  "CPT:93000": { title: "12-lead heart tracing with interpretation", words: "ECG EKG electrocardiogram heart rhythm", source: {
    label: "CMS billing article for electrocardiograms", href: "https://www.cms.gov/medicare-coverage-database/view/article.aspx?articleId=57326&ver=45",
  } },
  "CPT:97110": { title: "Rehabilitation exercises for strength and movement", words: "physical therapy therapeutic exercise flexibility endurance range of motion", source: rehab },
  "CPT:97112": { title: "Therapy to relearn normal movement and balance", words: "neuromuscular reeducation physical therapy coordination rehabilitation", source: rehab },
  "CPT:97116": { title: "Therapy to improve walking", words: "gait training physical therapy rehabilitation", source: rehab },
  "APR-DRG:138": { title: "Hospital care for bronchiolitis or pneumonia from RSV", words: "lungs breathing respiratory syncytial virus", source: pa },
  "APR-DRG:139": { title: "Hospital treatment for pneumonia", words: "lungs breathing lung infection", source: pa },
  "APR-DRG:140": { title: "Hospital care for COPD", words: "lungs breathing chronic obstructive pulmonary disease emphysema", source: pa },
  "APR-DRG:141": { title: "Hospital care for asthma", words: "lungs breathing", source: pa },
  "CDT:D0120": { title: "Routine dental checkup for a returning patient", words: "exam teeth oral periodic evaluation", source: dental },
  "CDT:D0140": { title: "Dental exam for a specific problem", words: "teeth dentist oral problem focused evaluation", source: dental },
  "CDT:D0150": { title: "Full dental examination", words: "teeth dentist oral comprehensive evaluation", source: dental },
  "CDT:D1110": { title: "Routine cleaning of adult teeth", words: "dental prophylaxis dentist preventive", source: dental },
  "RC:0250": { title: "General hospital pharmacy charges", words: "drug medication biologicals revenue center", source: {
    label: "CMS institutional claims manual, outpatient hospital", href: "https://www.cms.gov/regulations-and-guidance/guidance/manuals/downloads/clm104c04.pdf#page=238",
  } },
  "APC:5162": { title: "Level 2 ear, nose and throat procedures", words: "ENT otolaryngology outpatient", source: outpatient },
  "APC:5023": { title: "Level 3 visit to a hospital emergency department", words: "ER ED emergency room Type A outpatient", source: {
    label: "CMS outpatient payment analysis, APC 5023", href: "https://www.cms.gov/files/document/2024-cn-opps-2-times-rule-file.pdf#page=8",
  } },
};

export function codeExample(system: string, code: string) {
  return codeExamples[`${system}:${system === "APR-DRG" ? code.split("-")[0] : code}`];
}
