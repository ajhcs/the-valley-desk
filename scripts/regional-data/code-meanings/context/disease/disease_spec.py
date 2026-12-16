"""Fixed inputs for the disease context: region, sources, sites, measures and rules.

Shared by fetch_disease.py, build_disease.py and test_disease.py. No I/O here.
"""

RETRIEVED = "2026-12-15"

COUNTIES = {
    "42017": "Bucks",
    "42029": "Chester",
    "42045": "Delaware",
    "42091": "Montgomery",
    "42101": "Philadelphia",
    "34005": "Burlington",
    "34007": "Camden",
    "34015": "Gloucester",
    "34021": "Mercer",
}
STATES = {"PA": "Pennsylvania", "NJ": "New Jersey"}

CDC_LICENSE = (
    "CDC data are public domain; https://www.cdc.gov/other/agencymaterials.html permits reuse with "
    "attribution, a no-endorsement disclaimer, no change to substantive content, and a statement that "
    "the material is available free from CDC."
)
USCS_NOTICE = (
    "Source: U.S. Cancer Statistics, CDC and NCI (NPCR, SEER and NCHS). Values are reformatted, not "
    "changed. This use does not imply endorsement by CDC, NCI, HHS or the United States Government. "
    "The original data are available free at https://www.cdc.gov/united-states-cancer-statistics/."
)
DAILYMED_LICENSE = (
    "FDA-approved labeling (structured product labeling) as published by NLM DailyMed for public use; "
    "openFDA republishes the same labels as public domain (CC0). Only the Indications and Usage section is "
    "read, and only derived category ids and short matched phrases are published. This use does not imply "
    "endorsement by FDA or NLM."
)

# --- U.S. Cancer Statistics (CDC/NCI) public-use ASCII ---------------------------------------------
USCS_SOURCE = {
    "id": "uscs-1999-2023-ascii",
    "kind": "uscs_ascii",
    "url": "https://www.cdc.gov/cancer/uscs/USCS-1999-2023-ASCII.zip",
    "path": "context/disease/uscs-1999-2023/USCS-1999-2023-ASCII.zip",
    "publisher": "Centers for Disease Control and Prevention and National Cancer Institute (U.S. Cancer Statistics)",
    "effective_period": "Incidence 2019-2023 (5-year county aggregate); mortality 2020-2024",
    "data_year": "2019-2023 incidence; 2020-2024 mortality",
    "license_basis": CDC_LICENSE + " " + USCS_NOTICE,
}
USCS_COUNTY_MEMBER = "BYAREA_COUNTY.TXT"
USCS_STATE_MEMBER = "BYAREA.TXT"
USCS_COUNTY_PERIOD = {"Incidence": "2019-2023", "Mortality": "2020-2024"}

# Published site id -> (USCS site label, sex row used).
USCS_SITES = {
    "all_sites": ("All Cancer Sites Combined", "Male and Female"),
    "lung": ("Lung and Bronchus", "Male and Female"),
    "female_breast": ("Female Breast", "Female"),
    "colorectal": ("Colon and Rectum", "Male and Female"),
    "bladder": ("Urinary Bladder", "Male and Female"),
    "kidney": ("Kidney and Renal Pelvis", "Male and Female"),
    "melanoma": ("Melanomas of the Skin", "Male and Female"),
    "myeloma": ("Myeloma", "Male and Female"),
    "non_hodgkin_lymphoma": ("Non-Hodgkin Lymphoma", "Male and Female"),
    "hodgkin_lymphoma": ("Hodgkin Lymphoma", "Male and Female"),
    "leukemias": ("Leukemias", "Male and Female"),
    "liver": ("Liver and Intrahepatic Bile Duct", "Male and Female"),
    "esophagus": ("Esophagus", "Male and Female"),
    "stomach": ("Stomach", "Male and Female"),
    "oral_cavity_pharynx": ("Oral Cavity and Pharynx", "Male and Female"),
    "cervix": ("Cervix", "Female"),
    "corpus_uterus": ("Corpus and Uterus, NOS", "Female"),
    "prostate": ("Prostate", "Male"),
    "ovary": ("Ovary", "Female"),
    "mesothelioma": ("Mesothelioma", "Male and Female"),
}
USCS_SUPPRESSION = {
    "~": "fewer_than_16",
    "-": "state_requested",
    "+": "complementary",
    ".": "not_available",
    "": "missing",
}

# --- CDC PLACES county data (Commons pins) --------------------------------------------------------
PLACES_FIELDS = [
    "locationid", "measureid", "datavaluetypeid", "measure", "data_value_type", "data_value_unit",
    "category", "year", "data_value", "low_confidence_limit", "high_confidence_limit",
]
PLACES_WHERE = "locationid in ('42017','42029','42045','42091','42101','34005','34007','34015','34021')"
PLACES_SOURCES = [
    {
        "id": "cdc-places-county-2023",
        "view": "h3ej-a9ec",
        "release": "PLACES 2023 release",
        "reused_from": None,
        "path": "context/disease/places-h3ej-a9ec/places-county-2023.json",
        "data_year": "BRFSS 2020-2021 (per value)",
        "why": "The 2024 and 2025 releases carry no chronic kidney disease (KIDNEY) or cervical screening estimate.",
    },
    {
        "id": "cdc-places-county-2024",
        "view": "fu4u-a9bh",
        "release": "PLACES 2024 release",
        "reused_from": "scripts/regional-data/commons/cdc-fu4u-a9bh.json",
        "path": "context/disease/places-fu4u-a9bh/places-county-2024.json",
        "data_year": "BRFSS 2021-2022 (per value)",
    },
    {
        "id": "cdc-places-county-2025",
        "view": "swc5-untb",
        "release": "PLACES 2025 release",
        "reused_from": "scripts/regional-data/commons/cdc-swc5-untb.json",
        "path": "context/disease/places-swc5-untb/places-county-2025.json",
        "data_year": "BRFSS 2022-2023 (per value)",
    },
]
PLACES_MEASURES = [
    "ACCESS2", "ARTHRITIS", "CANCER", "CASTHMA", "CERVICAL", "CHD", "COLON_SCREEN", "COPD",
    "CSMOKING", "DIABETES", "KIDNEY", "MAMMOUSE", "OBESITY", "STROKE", "VISION",
]

# --- Drug labels (DailyMed SPL) -------------------------------------------------------------------
# Billing code -> labels read. Set ids were chosen on 2026-12-15 from DailyMed searches by brand
# name: the innovator's own listing, not repackagers, cosmetic or subcutaneous co-formulations
# that bill under other codes. Skin substitutes have no FDA drug label.
SKIN_SUBSTITUTES = ["Q4164", "Q4191", "Q4205", "Q4262", "Q4271", "Q4290"]
DRUG_LABELS = {
    "J9271": [("KEYTRUDA", "9333c79b-d487-4538-a9f0-71b91a02b287")],
    "J9144": [("DARZALEX FASPRO", "4bb241af-4299-4373-8762-2d6709515db0")],
    "J0897": [("PROLIA", "49e5afe9-a0c7-40c4-af9f-f287a80c5c88"),
              ("XGEVA", "628f0998-1206-4001-aeee-18133aa9f3bf")],
    "J0178": [("EYLEA", "f96cfd69-da34-41ee-90a9-610a4655cd1c")],
    "J9299": [("OPDIVO", "f570b9c4-6846-4de2-abfa-4d0a4ae4e394")],
    "J2777": [("VABYSMO", "04cc9ef7-c02a-4e92-a655-0062674e8487")],
    "J0129": [("ORENCIA", "0836c6ac-ee37-5640-2fed-a3185a0b16eb")],
    "J9173": [("IMFINZI", "8baba4ea-2855-42fa-9bd9-5a7548d4cec3")],
    "J3380": [("ENTYVIO", "6e94621c-1a95-4af9-98d1-52b9e6f1949c")],
    "J1569": [("GAMMAGARD LIQUID", "9d42adca-0dd7-4df7-864d-5a7feee52130")],
    "J0896": [("REBLOZYL", "82f4d266-3f52-41eb-86ba-0abf3cf468e8")],
    "91320": [("COMIRNATY", "48c86164-de07-4041-b9dc-f2b5744714e5")],
    "J9022": [("TECENTRIQ", "6fa682c9-a312-4932-9831-f286908660ee")],
    "J2350": [("OCREVUS", "9da42362-3bb5-4b83-b4bb-b59fd4e55f0d")],
    "J0177": [("EYLEA HD", "86d8848b-111b-4da9-8957-7cccef1b8f66")],
    "J9177": [("PADCEV", "b5631d3e-4604-4363-8f20-11dfc5a4a8ed")],
    "J3111": [("EVENITY", "471baba2-7154-4488-9891-0db2f46791e7")],
    "J1303": [("ULTOMIRIS", "a9a590d9-0217-43c7-908d-e62a71279791")],
    "91322": [("SPIKEVAX", "f96b315c-fa57-4876-a7e5-a9b584d8e6e6")],
    "J9358": [("ENHERTU", "7e67e73e-ddf4-4e4d-8b50-09d7514910b6")],
    "90662": [("FLUZONE HIGH-DOSE", "de0e2089-f781-4d47-99f5-c2a1b7b0f1eb")],
    "J1561": [("GAMMAKED", "8c004331-7a91-8046-7510-9b9b7d33ced7"),
              ("GAMUNEX-C", "ade6b84a-e95b-0a49-3296-f56208fdf35b")],
    "90677": [("PREVNAR 20", "d4e2cf51-e6a8-4103-bb1d-6120c6474ff8")],
    "J9228": [("YERVOY", "2265ef30-253e-11df-8a39-0800200c9a66")],
    "J0585": [("BOTOX", "33d066a9-34ff-4a1a-b38b-d10983df3300")],
    "J3262": [("ACTEMRA", "2e5365ff-cb2a-4b16-b2c7-e35c6bf2de13")],
    "J2353": [("SANDOSTATIN LAR DEPOT", "d0b7fe9e-7000-4b79-ba3b-291ce92c14f9")],
    "J1459": [("PRIVIGEN", "7e5649da-75be-4a42-8eeb-4aeba562c401")],
    "J9312": [("RITUXAN", "b172773b-3905-4a1c-ad95-bab4b6126563")],
    "J9332": [("VYVGART", "8aefc8e3-26d6-4ff6-aab9-a7542927e084")],
    "J2357": [("XOLAIR", "7f6a2191-adfb-48b9-9bfa-0d9920479f0d")],
    "J3245": [("ILUMYA", "c6a322bb-51b9-4f0e-8642-62a9682ffcde")],
    "J2781": [("SYFOVRE", "b4434e61-9ec9-4e0e-bd60-45aaa0a87e64")],
    "J0717": [("CIMZIA", "b4c2c9dc-a0bb-4d64-a667-a67ebe88392d")],
    "J9047": [("KYPROLIS", "ea66eb30-e665-4693-99a1-a9d3b4bbe2d6")],
    "J1745": [("REMICADE", "a0a046c1-056d-45a9-bfd9-13b47c24f257"),
              ("INFLIXIMAB (JANSSEN)", "b05c174f-832c-4321-b34f-2c4ad3742269")],
    "J2796": [("NPLATE", "c45f9a58-37c1-4f76-8e36-97d38c577037")],
    "J9298": [("OPDUALAG", "b22c9d83-3256-4e17-85f7-f331a504adc6")],
    "J1930": [("SOMATULINE DEPOT", "6e4a41fd-a753-4362-87ee-8cc56ed3660d")],
    "J9119": [("LIBTAYO", "4347ae1f-d397-4f18-8b70-03897e1c054a")],
    "J1300": [("SOLIRIS", "ebcd67fa-b4d1-4a22-b33d-ee8bf6b9c722")],
    "J1602": [("SIMPONI ARIA", "9e260a47-55af-4c92-8d88-a86ccc767fff")],
    "J1559": [("HIZENTRA", "7b58f5ff-0316-49a3-b585-1f6003ddb953")],
    "90653": [("FLUAD", "9dbbf304-7be3-4417-8285-a8f5fd20f977")],
}
DAILYMED_SPL_URL = "https://dailymed.nlm.nih.gov/dailymed/services/v2/spls/{setid}.xml"
LABEL_NOTES = {
    "J0897": "J0897 bills both Amgen denosumab products, Prolia and Xgeva; both labels are read.",
    "J1561": "J1561 bills Gamunex-C and Gammaked, the same immune globulin under two names; both labels are read.",
    "J1745": "J1745 bills innovator infliximab: Remicade and Janssen's unbranded infliximab. Biosimilars bill under their own Q-codes.",
    "J0585": "Only the therapeutic BOTOX label is read; BOTOX Cosmetic indications are cosmetic and outside Medicare coverage.",
    "J1930": "J1930 is read as Somatuline Depot; Cipla's lanreotide bills under J1932.",
    "J2353": "J2353 is the depot product only; plain Sandostatin injection bills under J2354.",
    "J9271": "KEYTRUDA QLEX (subcutaneous) bills under its own code and is not read.",
}

# --- Condition categories -------------------------------------------------------------------------
# id -> (group, label, [regex, ...], uscs site ids, PLACES measure ids). Patterns are matched
# case-insensitively against the label's Indications and Usage section with "Limitations of Use"
# sentences removed. Our own short labels; no label text is copied.
CATEGORIES = {
    # cancer
    "lung_cancer": ("cancer", "Lung cancer", [r"lung cancer", r"\bnsclc\b", r"\bsclc\b"], ["lung"], ["CANCER", "CSMOKING"]),
    "breast_cancer": ("cancer", "Breast cancer", [r"breast cancer"], ["female_breast"], ["CANCER", "MAMMOUSE"]),
    "colorectal_cancer": ("cancer", "Colorectal cancer", [r"colorectal"], ["colorectal"], ["CANCER", "COLON_SCREEN"]),
    "bladder_urothelial_cancer": ("cancer", "Bladder and urothelial cancer", [r"urothelial", r"bladder cancer"], ["bladder"], ["CANCER", "CSMOKING"]),
    "kidney_cancer": ("cancer", "Kidney cancer", [r"renal cell carcinoma"], ["kidney"], ["CANCER"]),
    "melanoma": ("cancer", "Melanoma", [r"melanoma"], ["melanoma"], ["CANCER"]),
    "multiple_myeloma": ("cancer", "Multiple myeloma", [r"multiple myeloma"], ["myeloma"], ["CANCER"]),
    "non_hodgkin_lymphoma": ("cancer", "Non-Hodgkin lymphoma", [r"non-hodgkin", r"large b-cell lymphoma", r"follicular lymphoma", r"mantle cell lymphoma"], ["non_hodgkin_lymphoma"], ["CANCER"]),
    "hodgkin_lymphoma": ("cancer", "Hodgkin lymphoma", [r"(?<!non-)(?<!non )hodgkin lymphoma"], ["hodgkin_lymphoma"], ["CANCER"]),
    "leukemia": ("cancer", "Leukemia", [r"leukemia"], ["leukemias"], ["CANCER"]),
    "head_neck_cancer": ("cancer", "Head and neck cancer", [r"head and neck"], ["oral_cavity_pharynx"], ["CANCER", "CSMOKING"]),
    "esophageal_gastric_cancer": ("cancer", "Esophageal and gastric cancer", [r"esophag", r"gastric (?:cancer|or|adenocarcinoma)"], ["esophagus", "stomach"], ["CANCER"]),
    "liver_biliary_cancer": ("cancer", "Liver and biliary cancer", [r"hepatocellular", r"biliary tract"], ["liver"], ["CANCER"]),
    "cervical_cancer": ("cancer", "Cervical cancer", [r"cervical cancer"], ["cervix"], ["CANCER", "CERVICAL"]),
    "endometrial_cancer": ("cancer", "Endometrial cancer", [r"endometrial"], ["corpus_uterus"], ["CANCER"]),
    "prostate_cancer": ("cancer", "Prostate cancer", [r"prostate cancer"], ["prostate"], ["CANCER"]),
    "ovarian_cancer": ("cancer", "Ovarian cancer", [r"ovarian"], ["ovary"], ["CANCER"]),
    "sarcoma": ("cancer", "Sarcoma", [r"sarcoma"], [], ["CANCER"]),
    "mesothelioma": ("cancer", "Mesothelioma", [r"mesothelioma"], ["mesothelioma"], ["CANCER"]),
    "skin_cancer_nonmelanoma": ("cancer", "Non-melanoma skin cancer", [r"cutaneous squamous cell", r"basal cell carcinoma", r"merkel cell"], [], []),
    "tumor_agnostic_solid": ("cancer", "Solid tumours (any site)", [r"solid tumou?rs"], ["all_sites"], ["CANCER"]),
    "neuroendocrine_tumors": ("cancer", "Neuroendocrine tumours", [r"neuroendocrine", r"carcinoid", r"vipoma"], [], []),
    "myelodysplastic_syndromes": ("blood", "Myelodysplastic syndromes", [r"myelodysplastic"], [], []),
    "cancer_bone_complications": ("cancer", "Bone complications of cancer", [r"skeletal-related events", r"hypercalcemia of malignancy", r"giant cell tumor of bone"], [], []),
    # eye
    "neovascular_amd": ("eye", "Wet age-related macular degeneration", [r"neovascular \(wet\) age-related macular", r"neovascular age-related macular", r"wet age-related macular"], [], ["VISION"]),
    "geographic_atrophy": ("eye", "Geographic atrophy (dry AMD)", [r"geographic atrophy"], [], ["VISION"]),
    "diabetic_eye_disease": ("eye", "Diabetic macular edema and retinopathy", [r"diabetic macular edema", r"diabetic retinopathy"], [], ["VISION", "DIABETES"]),
    "retinal_vein_occlusion": ("eye", "Retinal vein occlusion", [r"retinal vein occlusion"], [], ["VISION"]),
    "retinopathy_of_prematurity": ("eye", "Retinopathy of prematurity", [r"retinopathy of prematurity"], [], []),
    # rheumatology and bone
    "rheumatoid_arthritis": ("rheumatology", "Rheumatoid arthritis", [r"rheumatoid arthritis"], [], ["ARTHRITIS"]),
    "psoriatic_arthritis": ("rheumatology", "Psoriatic arthritis", [r"psoriatic arthritis"], [], ["ARTHRITIS"]),
    "axial_spondyloarthritis": ("rheumatology", "Ankylosing spondylitis and axial spondyloarthritis", [r"ankylosing spondylitis", r"axial spondyloarthritis"], [], ["ARTHRITIS"]),
    "juvenile_idiopathic_arthritis": ("rheumatology", "Juvenile idiopathic arthritis", [r"juvenile idiopathic arthritis"], [], []),
    "giant_cell_arteritis": ("rheumatology", "Giant cell arteritis", [r"giant cell arteritis"], [], []),
    "vasculitis_anca": ("rheumatology", "ANCA vasculitis (GPA and MPA)", [r"granulomatosis with polyangiitis", r"microscopic polyangiitis"], [], []),
    "systemic_sclerosis_ild": ("rheumatology", "Systemic sclerosis lung disease", [r"systemic sclerosis"], [], []),
    "osteoporosis": ("bone", "Osteoporosis and bone loss", [r"osteoporosis", r"bone mass"], [], []),
    # gut, skin, allergy, lung
    "crohns_disease": ("gastroenterology", "Crohn's disease", [r"crohn"], [], []),
    "ulcerative_colitis": ("gastroenterology", "Ulcerative colitis", [r"ulcerative colitis"], [], []),
    "plaque_psoriasis": ("dermatology", "Plaque psoriasis", [r"plaque psoriasis"], [], []),
    "pemphigus": ("dermatology", "Pemphigus vulgaris", [r"pemphigus"], [], []),
    "chronic_urticaria": ("dermatology", "Chronic spontaneous urticaria", [r"urticaria"], [], []),
    "hyperhidrosis": ("dermatology", "Severe underarm sweating", [r"hyperhidrosis"], [], []),
    "asthma": ("respiratory", "Asthma", [r"asthma"], [], ["CASTHMA"]),
    "copd": ("respiratory", "COPD", [r"chronic obstructive pulmonary disease"], [], ["COPD", "CSMOKING"]),
    "nasal_polyps": ("respiratory", "Chronic sinusitis with nasal polyps", [r"nasal polyps"], [], []),
    "food_allergy": ("allergy", "IgE-mediated food allergy", [r"food allerg"], [], []),
    # neurology
    "multiple_sclerosis": ("neurology", "Multiple sclerosis", [r"(?:relapsing|progressive)[^.;]{0,40}multiple sclerosis"], [], []),
    "myasthenia_gravis": ("neurology", "Myasthenia gravis", [r"myasthenia gravis"], [], []),
    "nmosd": ("neurology", "Neuromyelitis optica spectrum disorder", [r"neuromyelitis optica"], [], []),
    "cidp_mmn": ("neurology", "CIDP and multifocal motor neuropathy", [r"chronic inflammatory demyelinating polyneuropathy", r"multifocal motor neuropathy"], [], []),
    "chronic_migraine": ("neurology", "Chronic migraine", [r"chronic migraine"], [], []),
    "spasticity_dystonia": ("neurology", "Spasticity, dystonia and eye muscle disorders", [r"spasticity", r"cervical dystonia", r"blepharospasm", r"strabismus"], [], []),
    "overactive_bladder": ("urology", "Overactive bladder and detrusor overactivity", [r"overactive bladder", r"detrusor overactivity"], [], []),
    # blood and immune
    "pnh": ("blood", "Paroxysmal nocturnal hemoglobinuria", [r"paroxysmal nocturnal hemoglobinuria"], [], []),
    "ahus": ("blood", "Atypical hemolytic uremic syndrome", [r"atypical hemolytic uremic syndrome"], [], []),
    "immune_thrombocytopenia": ("blood", "Immune thrombocytopenia", [r"immune thrombocytopeni", r"thrombocytopenic purpura"], [], []),
    "thalassemia_anemia": ("blood", "Anemia in beta thalassemia", [r"thalassemia"], [], []),
    "acute_radiation_syndrome": ("blood", "Acute radiation syndrome (bone marrow)", [r"acute radiation syndrome"], [], []),
    "primary_immunodeficiency": ("immunology", "Primary immunodeficiency", [r"primary humoral immunodeficiency", r"primary immunodeficiency"], [], []),
    "al_amyloidosis": ("blood", "Light chain amyloidosis", [r"amyloidosis"], [], []),
    "gvhd_prevention": ("immunology", "Graft-versus-host disease prevention", [r"graft[- ]versus[- ]host"], [], []),
    "cytokine_release_syndrome": ("immunology", "Cytokine release syndrome", [r"cytokine release syndrome"], [], []),
    "acromegaly": ("endocrine", "Acromegaly", [r"acromegaly"], [], []),
    # infections
    "covid19": ("infection", "COVID-19", [r"covid-19", r"sars-cov-2"], [], []),
    "influenza": ("infection", "Influenza", [r"influenza"], [], []),
    "pneumococcal_disease": ("infection", "Pneumococcal disease", [r"pneumococcal", r"streptococcus pneumoniae"], [], []),
    # skin substitutes (no label)
    "chronic_wounds": ("wound", "Chronic wounds (skin substitute)", [], [], ["DIABETES"]),
}
LIMITATION_RE = r"limitations? of use\s*:?[^.]*\."

# Supportive uses: a cancer named only as the setting of a bone-protection indication. The span is
# recorded under supportive_categories (with cancer_bone_complications) and removed before the main
# match, so the drug is not counted as treating that cancer.
SUPPORTIVE_RES = [
    r"(?:aromatase inhibitor|androgen deprivation) therapy (?:\(adt\) )?for (?:non-?metastatic )?(?:breast|prostate) cancer",
    r"multiple myeloma and (?:in patients with )?bone metasta\w* from solid tumou?rs",
]
