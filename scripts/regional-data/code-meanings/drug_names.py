"""Link hospital drug price rows to named drug ingredients, by code or by name.

Usage:
  python3 -B drug_names.py run RAW_ROOT ARCHIVE OUT_DIR [--extra-archive ROOT] [--ndc-extra RAW_EXTRA] [--jobs N]
  python3 -B drug_names.py publish OUT_DIR NAME_VERDICTS.jsonl [--history-verdicts HISTORY_VERDICTS.jsonl]

`run` reads every row of the 75 indexed price files (as observe.py does) and
decides, for each row, whether it is a drug row and how it is tied to a named
ingredient:

  code      a drug code that yields RxNorm ingredients: a valid NDC with
            RxNorm ingredients or an FDA product whose substances map to
            them (an excluded product borrows the substances of products under
            the same NDA, ANDA or BLA, else its FDA name is matched); or a
            HCPCS Level II drug code whose public descriptor names an
            ingredient; or a CPT drug code named in Part B Spending by Drug
  history   (with --ndc-extra) an NDC the current lists do not hold, given
            RxNorm ingredients by the FDA unfinished-drugs files or by RxNav
            NDC history (historystatus ingredient RxCUIs only)
  name      no such code, but the row's description names an ingredient
            under the conservative rules below
  code_no_ingredient
            a drug code that links (an ASP crosswalk NDC, an FDA product,
            a named HCPCS/CPT code) but yields no ingredient, and no
            history or name link
  unlinked  a drug row with none of these

A history link whose ingredients are disjoint from the description's name
match is not used: the row is unlinked with reason history_disjoint.

A row is a drug row when it reports an NDC or a drug HCPCS/CPT code (named or
not otherwise classified), or, when it reports no service code, a pharmacy
revenue code (025x, 063x) or a drug type of measurement, or when its
description is linked by name. Skin substitutes and wound matrices
(HCPCS Q4100-Q4399) are products, not drugs, even though they appear in the
ASP files; so are platelet products (Q9987-Q9988), an enteral enzyme
cartridge (Q9994) and DME supply codes (A9900-A9999). They count as non-drug
product rows and never as drug rows. A Level II code whose descriptor begins
"Injection procedure" is a procedure.

Name rules. The dictionary holds RxNorm ingredient (IN), precise ingredient
(PIN) and brand (BN) names from the pinned Current Prescribable Content,
FDA NDC Directory proprietary names whose substances all map to RxNorm
ingredients, salt abbreviations of multi-word ingredient names (POTASSIUM CHL),
and a short curated list of pharmacy abbreviations (KCL, NS, D5W, APAP).
Multiple-ingredient (MIN) names are not used.
Descriptions are upper-cased and split into letter and number tokens, and
names match whole token runs, longest first. A token of seven or more letters
that begins exactly one ingredient's names (a truncated name such as
HYDROCOD) also matches. A name links only when
  - the row reports no service code (DRG, APC, ICD, HIPPS, CMG, CDT, or a
    non-drug CPT/HCPCS code),
  - the description has no lab, imaging, procedure or supply word (LEVEL,
    ASSAY, SCAN, ADMIN, KIT, CATHETER, DRESSING ...),
  - the description shows a strength (a number followed by MG, ML, UNIT, %
    ...) or a dose form (TAB, INJ, VIAL, CREAM ...), or the row carries a
    pharmacy marker, and
  - names that are also lab analytes or common words (GLUCOSE, CALCIUM,
    DIGOXIN, INSULIN, WATER ...) need a strength or a pharmacy marker.
  - a description whose only names are diluents or vehicles (sodium
    chloride, glucose, water, lactated Ringer's: NS, D5W, SALINE ...) does not
    link when another word in it is not a known form, unit or vehicle word
    (GENT 80 MG/VANCO 1 G/.../NS, NEO-SYNE 10MG/250 D5W): the drug is
    missed, so the row is left unlinked with reason diluent_only.
  - D 5, D 10 and D 50 (dextrose) do not match after VIT or VITAMIN or
    before MCG, IU or UNITS.
Single tokens shorter than four letters never match, except curated
abbreviations, and a name that maps to two different ingredient sets at the
same rank is dropped.

OUT_DIR (private) receives links.jsonl.gz (one line per drug row: file, row
locator, category, how it linked, ingredient RxCUIs and matched terms),
sample-names.jsonl and sample-history.jsonl (seeded uniform random samples
of name and history links for hand review), unlinked-top.jsonl (the most
frequent unlinked descriptions), vehicle-links-top.jsonl (the most frequent
name links that name only a diluent), aggregate.json and receipt.json.
`publish` merges the hand verdicts into the public drugs/name-coverage.json,
which holds no description text beyond RxNorm ingredient names and hospital
names. Standard library only; outputs are deterministic.
"""

import argparse
from bisect import bisect_left
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
import gzip
from hashlib import sha256
import heapq
import io
import json
import multiprocessing
from pathlib import Path
import re
import sys
from zipfile import ZipFile

from normalize import HCPCS_SYSTEMS, hcpcs_shape, resolve_ndc, revenue_code, system_key
import vocab

HERE = Path(__file__).resolve().parent
PUBLIC = HERE / "drugs" / "name-coverage.json"
SAMPLES = {"name": (100, "drug-names-r2-2026-12-16"), "history": (40, "drug-history-r2-2026-12-16")}
SAMPLE_FILES = {"name": "sample-names.jsonl", "history": "sample-history.jsonl"}
CATEGORIES = ("code", "history", "name", "code_no_ingredient", "unlinked")
INGREDIENT_CATEGORIES = ("code", "history", "name")
APPLICATION = re.compile(r"(NDA|ANDA|BLA)[0-9]+")

# HCPCS codes in the drug ranges or the ASP files that are products, not drugs: skin substitutes and
# wound matrices (in the ASP files), platelet products and their pathogen test, an enteral enzyme
# cartridge, and DME supply codes.
NON_DRUG_PRODUCT_RANGES = (("Q4100", "Q4399"), ("Q9987", "Q9988"), ("Q9994", "Q9994"), ("A9900", "A9999"))


def non_drug_product(code):
    return any(lo <= code <= hi for lo, hi in NON_DRUG_PRODUCT_RANGES)

SERVICE_SYSTEMS = frozenset({"MS-DRG", "APR-DRG", "APC", "DRG", "TRIS-DRG", "HIPPS", "CMG", "CDT", "ICD",
                             "ICD-10", "ICD10", "ICD-10-CM", "ICD-10-PCS"})
PHARMACY_RC = re.compile(r"0(25[0-9]|63[0-9])")

# Words ------------------------------------------------------------------------------

UNITS = frozenset("""MG MGS MCG MICROGRAM MICROGRAMS G GM GMS GRAM GRAMS KG ML MLS L LITER LITERS LITRE UNIT UNITS UN U
IU MU MEQ MMOL MOSM MCI MILLICURIE MILLICURIES MICROCURIE MICROCURIES UCI PCT PERCENT NG""".split()) | {"%"}
FORMS = frozenset("""TAB TABS TABLET TABLETS CAP CAPS CAPSULE CAPSULES CPSL INJ INJECTION INJECTABLE INJECTIONS VIAL VIALS
VL AMP AMPUL AMPULE AMPOULE SOLN SOLUTION SOL SUSP SUSPENSION SUSR SYRUP SYR ELIX ELIXIR ELX LIQ LIQUID CONC
CONCENTRATE CREAM CRM OINT OINTMENT GEL JELLY LOTION PASTE SHAMPOO PATCH PTCH SUPP SUPPOS SUPPOSITORY ENEMA NEB
NEBULE INHAL INHALATION INHALER MDI HFA AEROSOL SPRAY DROP DROPS OPHTH OPHTHALMIC OPH OPTH OTIC PO ORAL IV IVPB IM SQ
SUBQ SUBCUT PREMIX PREMIXED PIGGYBACK BAG ODT ER XR XL SR CR DR EC CHEW CHEWABLE LOZENGE LOZ TROCHE FILM PWD POWDER
GRANULES PKT PACKET SACHET PEN SYRG PFS CARTRIDGE UD DOSE DOSES PF MDV SDV PREFILLED KWIKPEN FLEXPEN AUTOINJECTOR
TOPICAL VAGINAL RECTAL TRANSDERMAL INTRATHECAL RESPIMAT DISKUS HANDIHALER ELLIPTA FLEXTOUCH SOLOSTAR NASAL""".split())
EXCLUDE = frozenset("""LEVEL LEVELS LVL ASSAY SERUM PLASMA URINE BLOOD CSF TEST TESTS TESTING PANEL SCREEN QUANT
QUANTITATIVE QUAL QUALITATIVE ANTIBODY ANTIBODIES AB AG ANTIGEN IGE IGG IGM IGA TITER CULTURE SUSCEPTIBILITY
SENSITIVITY METABOLITE METABOLITES METABOL CONFIRMATION CONFIRM TOXICOLOGY PCR GENOTYPE CHALLENGE TOLERANCE
STIMULATION SUPPRESSION SCAN CT MRI MRA XRAY RADIOGRAPH ULTRASOUND ECHO ANGIO ANGIOGRAM ANGIOGRAPHY VENOGRAM
ARTHROGRAM MYELOGRAM CYSTOGRAM FLUORO FLUOROSCOPY STUDY IMAGING SPECT ADMIN ADMINISTRATION ADM ADDL THERAPY
TREATMENT TX PROCEDURE PROC SURGERY VISIT CONSULT EVAL EVALUATION SESSION EDUCATION CLASS JOINT BURSA TENDON
TRIGGER FACET NERVE BLOCK ARTHROCENTESIS KIT KITS TRAY CATHETER CATH TUBING TUBE DRESSING GAUZE SPONGE BANDAGE
TAPE PAD PADS WIPE WIPES SWAB SWABS SWABSTICK SWABSTICKS APPLICATOR APPLICATORS STRIP STRIPS LANCET LANCETS METER
MONITOR SENSOR ELECTRODE PROBE FILTER PUMP NEEDLE NEEDLES GLOVE GLOVES MASK DRAPE GOWN SUTURE STENT BALLOON IMPLANT
MESH GRAFT CEMENT BEAD BEADS SEALANT RENTAL FORMULA FEEDING ENTERAL DIET MEAL DEVICE SPACER CANNULA TROCAR""".split())
# Ingredients that are also lab analytes, hormones measured in labs, or common words: these need a strength or a pharmacy marker.
WEAK = frozenset(w.replace("|", " ") for w in """oxygen water alcohol ethanol glucose calcium potassium sodium magnesium
iron zinc copper lithium barium iodine albumin insulin heparin digoxin vancomycin gentamicin tobramycin amikacin
phenytoin phenobarbital carbamazepine theophylline acetaminophen salicylic|acid methotrexate tacrolimus cyclosporine
sirolimus everolimus caffeine testosterone estradiol progesterone hydrocortisone cortisol levothyroxine thyroxine
liothyronine glucagon urea ammonia lactic|acid folic|acid cyanocobalamin vitamin|b12 vitamin|d cholecalciferol ergocalciferol
ascorbic|acid thiamine pyridoxine phosphorus selenium chromium manganese fluoride charcoal glycerin lanolin
petrolatum talc menthol camphor pectin starch nitrogen helium carbon|dioxide nitrous|oxide honey collagen gelatin
silver gold histamine valproic|acid procainamide quinidine haloperidol clozapine amitriptyline nortriptyline
imipramine desipramine doxepin cocaine morphine oxycodone fentanyl methadone buprenorphine codeine hydrocodone
tramadol amphetamine methamphetamine alprazolam diazepam lorazepam clonazepam oxazepam temazepam""".split())
# Names never matched: common English or supply words that happen to be ingredient or brand names.
STOP = frozenset(w.replace("|", " ") for w in """air water care clear cool relief daily health natural balance comfort
advanced plus complete active gentle original regular extra strength maximum ultra sport fresh soft protect
defense essential pure simple total control restore repair renew boost focus calm sleep night day cold hot ice
pain fever allergy sinus cough itch acne baby kids children adult senior women men his her you one two three
first aid hand foot body face skin eye ear nose mouth lip hair nail tooth gum dry wet oil salt sugar sterile
saline|solution lubricant moisturizer sunscreen sanitizer antiseptic disinfectant cleanser soap wash rinse
mouthwash toothpaste powder solution cream gel lotion ointment spray drops tablet tablets capsule capsules liquid
injection kit pack system unit units dose formula premium select choice value basic classic best good guard
shield block barrier seal fix bond glue film foam fiber gas fire light dark blue red green white black gold
silver diamond star sun moon rain snow storm cloud wind wave ocean sea river lake mountain rock stone sand earth
tree leaf flower rose lily ivy oak pine cedar mint lemon lime orange cherry grape berry apple peach banana
vanilla chocolate coffee tea milk honey butter cheese bread rice corn wheat oats bean nut nuts seed seeds alpha
beta gamma delta omega nova neo pro max mini micro macro mega super hyper hypo iso para meta ortho trans cis
sodium potassium calcium magnesium oxygen nitrogen hydrogen carbon helium argon chlorine
fluorine sulfur phosphorus boron tin lead mercury cobalt nickel
contrast dye isolation multi|vitamin vitamin vitamins mineral minerals electrolyte electrolytes
nutrition supplement protein amino|acids lipids fat dextrose|in|water emergency standard special drugs drug
pharmacy medication medications iv|solution titanium""".split())
# English words that begin an ingredient or brand name; never read as a truncated name.
PREFIX_STOP = frozenset("""BLADDER PUNCTURE MEDICAL RETINAL DEXTRIN DIABETIC TOPICAL ACTIVATED CONJUGATE CONJUGATED
RECOMBINANT MICROSPHERE MICROSPHERES INFLUENZA MENINGOCOCCAL PNEUMOCOCCAL VACCINIA SMALLPOX RUBELLA MEASLES
HEPATITIS RABIES TETANUS DIPHTHERIA PERTUSSIS VARICELLA ZOSTER ROTAVIRUS GINSENG ENFAMIL NITROUS SELENIUM
GADOLINIUM CHLORIDE CHLORID PHOSPHATE CARBONATE BICARBONATE SULFATE HYDROXIDE CHLORAT NITRATE ACETATE CITRATE
GLUCONATE LACTATE OXIDE PEROXIDE ALCOHOL CALCIUM SODIUM POTASSIUM MAGNESIUM AMMONIUM ALUMINUM ADRENAL PORCINE BOVINE
HUMAN PURIFIED TITANIUM ACTIVATE BEDSIDE SOLVENT CORRECT PREVENT PHYSIOL POLYURETHANE POLYPROPYLENE INTESTINE
ARTHRITIS CHOCOLAT CHOCOLATE BREWERS FOLLICLE EPIDERM LYMPHOCYTE FIBROBLAST IMMUNOGLOBULIN""".split())
# Excipients: matched alone in a vaccine description they name the diluent, not the drug.
EXCIPIENTS = frozenset({"SUCROSE", "WATER", "STERILE WATER", "TROMETHAMINE", "SODIUM CHLORIDE", "NS", "NACL", "SALINE"})
VACCINE_WORDS = frozenset({"VAC", "VACC", "VACCINE", "VACCN", "VACCINES"})
# Diluents and vehicles: a link that names only these misses the drug when the description has another word.
DILUENT_NAMES = ("sodium chloride", "glucose", "water")
RINGERS_NAMES = ("sodium chloride", "lactate", "potassium chloride", "calcium chloride")
# Words that may stand beside a diluent without naming a drug: vehicle words, containers, makers, fillers.
VEHICLE_WORDS = frozenset("""SODIUM CHLORIDE CHLORID CHLOR CHL SOD NACL SALINE SALIN NORMAL NORM HALF QUARTER STRENGTH
DEXTROSE DEXT DEX GLUCOSE WATER WTR STERILE STER STRL BACTERIOSTATIC BACT BACTERIO BACTERIOST PRESERVATIVE PRESERV FREE
FOR AND WITH THE PER IN OF TO OR BY USE ONLY NOT ALL ANY EACH NEW OLD LARGE SMALL MINI MICRO MEDIUM LG SM HIGH LOW
IRRIGATION IRRIG IRR IRRIGAT IRRIGATING FLUSH FLUSHES FLUSHING BOLUS DRIP INFUSION INFUS INF CONTINUOUS CONT HYDRATION
FLUID FLUIDS DILUENT DILUENTS DILUTION ADDITIVE ADDITIVES MIX MIXED ADMIXTURE NONE PLAIN BASE VEHICLE
CONTAINER CONTAINERS BOTTLE BOTTLES BTL PLASTIC GLASS FLEX FLEXIBLE VIAFLEX FREEFLEX EXCEL EXCELL MINIBAG MINIBAGS
ADDEASE ADDVANTAGE ADD VANTAGE MINI PARTIAL FILL FILLED PARTIALFILL SYRINGE SYRINGES SYRNG SYG ABBOJECT LIFESHIELD
ANSYR CARPUJECT LUER LOCK LOK TIP ECOLITE ECOFLAC PAB ISOLYTE LVP SVP CUP CUPS SQUEEZE POUR SPIKE PORT
BAXTER HOSPIRA BRAUN BBRAUN FRESENIUS KABI ICU MEDEFIL BD POSIFLUSH NOVAPLUS PREMIERPRO PREMIER
EACH EA BX BOX PK PKG CS CASE CTN UNIT DOSE ML CC LTR LT LTRS MLS
RINSE SOAK STOCK FLOOR CODE CART TRAY PREP PRE ONE TWO HYPERTONIC HYPOTONIC ISOTONIC CONCENTRATED
NEBULIZER NEBULIZED NEB RESPULES RESPIRATORY INHALANT NEBU NEBULIZATION INH INHALED
INTRAVENOUS INTRAVENO IVS STEP CUSTOM COMPOUNDING COMPOUNDIN WRAPPER WRAP WRAPPE III NEONATE NEONATAL NEO PED PEDS NICU
NRSY NURSERY VFLEX VISIV PARENTERAL TRANSDUCER INTRACARDIAC CVP ARTERIAL VENOUS CARRIER SIMPLE HYPOGLYCEMIA
REPLACEMENT RATE CALCULATED BASED DURATION POST LIQD SOLUBLE BLIST BLISTER PACK INTRAUTERINE NAS SPR CTB
HYPERTONICITY DIL SALINEX DEEP SEA NOSE ADV IDS MAR DRAIN CNR INTEROP INTERO NON DEHP SQUEEZ CHILLED ORD ROUNDING
PROTOC PROTOCOL JECT BAGS MIN PLUS POS DIS HMB SDM CHLRD RNGRS LACTADED LACTATED RINGERS RINGER EYE WASH
SWEET CHEEKS
""".split())
DEXTROSE_SHORT = frozenset({("D", "5"), ("D", "10"), ("D", "50")})

# Salt words: stripped from FDA substance names to find their RxNorm ingredient.
SALT_WORDS = frozenset("""HYDROCHLORIDE HCL DIHYDROCHLORIDE HYDROBROMIDE SODIUM POTASSIUM CALCIUM MAGNESIUM SULFATE
BISULFATE ACETATE CITRATE PHOSPHATE SUCCINATE TARTRATE BITARTRATE MALEATE FUMARATE MESYLATE BESYLATE TOSYLATE
MALATE LACTATE GLUCONATE CHLORIDE BROMIDE IODIDE NITRATE OXALATE PAMOATE STEARATE PROPIONATE DIPROPIONATE
VALERATE BUTYRATE FUROATE XINAFOATE DECANOATE ENANTHATE CYPIONATE UNDECANOATE HYCLATE MONOHYDRATE DIHYDRATE
TRIHYDRATE HEMIHYDRATE SESQUIHYDRATE ANHYDROUS HYDRATE TROMETHAMINE MEGLUMINE DISODIUM DIPOTASSIUM TRISODIUM
BENZOATE PALMITATE ESTOLATE ETHYLSUCCINATE MONONITRATE HEMIFUMARATE SALICYLATE BISMUTH ACETONIDE PENTAHYDRATE
HEPTAHYDRATE HEXAHYDRATE DIACETATE LYSINE ARGININE CHOLINE OLAMINE ZINC""".split())
# Abbreviations of salt words inside multi-word ingredient names: POTASSIUM CHLORIDE -> POTASSIUM CHL, K CHLORIDE.
SALT_ABBREV = {"SODIUM": ("SOD", "NA"), "POTASSIUM": ("POT", "POTASS", "K"), "MAGNESIUM": ("MAG", "MG"),
               "CALCIUM": ("CALC", "CA"), "CHLORIDE": ("CHL", "CL"), "SULFATE": ("SULF", "SO4"),
               "BICARBONATE": ("BICARB",), "GLUCONATE": ("GLUC", "GLUCON"), "CARBONATE": ("CARB",),
               "PHOSPHATE": ("PHOS", "PHOSPH", "PO4"), "ACETATE": ("ACET",), "CITRATE": ("CIT",), "OXIDE": ("OX",),
               "HYDROXIDE": ("HYDROX",), "HYDROCHLORIDE": ("HCL",), "SUCCINATE": ("SUCC",), "TARTRATE": ("TART",)}
# Curated pharmacy abbreviations: term -> RxNorm ingredient names. Each must resolve to IN names in the release.
ABBREVIATIONS = {
    "KCL": ("potassium chloride",), "K CL": ("potassium chloride",), "NACL": ("sodium chloride",),
    "NA CL": ("sodium chloride",), "NS": ("sodium chloride",), "NSS": ("sodium chloride",),
    "NORMAL SALINE": ("sodium chloride",), "SALINE": ("sodium chloride",), "D5W": ("glucose",),
    "D5": ("glucose",), "D10": ("glucose",), "D10W": ("glucose",), "D50": ("glucose",), "D50W": ("glucose",),
    "D20": ("glucose",), "D20W": ("glucose",), "D25": ("glucose",), "D25W": ("glucose",), "D70": ("glucose",),
    "D70W": ("glucose",),
    "D 5": ("glucose",), "D 10": ("glucose",), "D 50": ("glucose",), "D5NS": ("glucose", "sodium chloride"),
    "DEXTROSE": ("glucose",), "LR": ("sodium chloride", "lactate", "potassium chloride", "calcium chloride"),
    "LACTATED RINGERS": ("sodium chloride", "lactate", "potassium chloride", "calcium chloride"),
    "LACT RINGERS": ("sodium chloride", "lactate", "potassium chloride", "calcium chloride"),
    "RINGERS LACTATE": ("sodium chloride", "lactate", "potassium chloride", "calcium chloride"),
    "APAP": ("acetaminophen",), "HCTZ": ("hydrochlorothiazide",), "MGSO4": ("magnesium sulfate",),
    "MG SO4": ("magnesium sulfate",), "NAHCO3": ("sodium bicarbonate",), "NA BICARB": ("sodium bicarbonate",),
    "CACL": ("calcium chloride",), "CACL2": ("calcium chloride",), "CA CL": ("calcium chloride",),
    "K PHOS": ("potassium phosphate",), "KPHOS": ("potassium phosphate",), "NA PHOS": ("sodium phosphate",),
    "NAPHOS": ("sodium phosphate",), "NTG": ("nitroglycerin",), "ASA": ("aspirin",), "TPA": ("alteplase",),
    "SMX TMP": ("sulfamethoxazole", "trimethoprim"), "TMP SMX": ("sulfamethoxazole", "trimethoprim"),
    "SMZ TMP": ("sulfamethoxazole", "trimethoprim"), "VITAMIN B12": ("vitamin b12",),
    "VIT B12": ("vitamin b12",), "VITAMIN B1": ("thiamine",), "VIT B1": ("thiamine",), "VITAMIN B6": ("pyridoxine",),
    "VIT B6": ("pyridoxine",), "VITAMIN C": ("ascorbic acid",), "VIT C": ("ascorbic acid",),
    "VITAMIN D3": ("cholecalciferol",), "VIT D3": ("cholecalciferol",), "VITAMIN D2": ("ergocalciferol",),
    "VITAMIN K": ("vitamin k1",), "VITAMIN K1": ("vitamin k1",), "VIT K": ("vitamin k1",), "PHYTONADIONE": ("vitamin k1",),
    "EPINEPH": ("epinephrine",), "NOREPI": ("norepinephrine",), "HYDROCOD ACET": ("hydrocodone", "acetaminophen"),
    "OXYCOD ACET": ("oxycodone", "acetaminophen"), "CHARCOAL": ("activated charcoal",), "LIDO": ("lidocaine",),
    "CYANOCOBALAMIN": ("vitamin b12",), "WATER FOR INJECTION": ("water",), "SODIUM PHOSPHATES": ("sodium phosphate",),
    "POTASSIUM PHOSPHATES": ("potassium phosphate",), "FACTOR 8": ("factor viii",), "FACTOR 9": ("factor ix",),
    "IMMUNE GLOBULIN": ("immunoglobulin g",),
    "BUPIV": ("bupivacaine",), "EPI": ("epinephrine",), "PIP TAZO": ("piperacillin", "tazobactam"),
    "AMP SULB": ("ampicillin", "sulbactam"), "AMOX CLAV": ("amoxicillin", "clavulanate"),
}
ABBREVIATION_WEAK = frozenset({"NS", "NSS", "SALINE", "NORMAL SALINE", "LR", "D5", "D10", "D50", "D 5", "D 10", "D 50",
                               "D20", "D25", "D70",
                               "DEXTROSE", "ASA", "TPA", "KCL", "NACL"})
PREFIX_MIN = 7
RANK = {"in": 0, "pin": 1, "abbrev": 1, "salt": 2, "bn": 3, "fda_brand": 4}

_TOKEN = re.compile(r"[A-Z]+|[0-9]+(?:\.[0-9]+)?|%")
_ROMAN_HYDRATE = re.compile(r"\((?:[^)]*HYDRATE[^)]*)\)")


def tokens(text):
    """Upper-case letter runs, numbers and % signs. Apostrophes join (RINGER'S -> RINGERS)."""
    return _TOKEN.findall((text or "").upper().replace("'", "").replace("’", ""))


# Dictionary ----------------------------------------------------------------------------

def read_rxnorm_names(raw, source):
    """({rxcui: (tty, name)}, {rxcui: {IN rxcuis}}, {rxcui: [synonym names]}) for IN, PIN, BN and MIN concepts."""
    keep = {"IN", "PIN", "BN", "MIN"}
    concept, synonyms = {}, defaultdict(list)
    with ZipFile(vocab.checked(raw, source)) as z:
        with z.open("rrf/RXNCONSO.RRF") as fh:
            for line in io.TextIOWrapper(fh, encoding="utf-8"):
                f = line.rstrip("\n").split("|")
                if f[11] != "RXNORM" or f[16] == "O":
                    continue
                if f[12] in keep:
                    concept[f[0]] = (f[12], f[14])
                elif f[12] in ("SY", "TMSY"):
                    synonyms[f[0]].append(f[14])
        links = defaultdict(set)
        with z.open("rrf/RXNREL.RRF") as fh:
            for line in io.TextIOWrapper(fh, encoding="utf-8"):
                f = line.rstrip("\n").split("|")
                if f[10] != "RXNORM":
                    continue
                one, two, rela = f[0], f[4], f[7]  # RXCUI2 --RELA--> RXCUI1
                a, b = concept.get(two, ("",))[0], concept.get(one, ("",))[0]
                if (a, rela, b) in (("BN", "tradename_of", "IN"), ("PIN", "form_of", "IN"), ("MIN", "has_part", "IN")):
                    links[two].add(one)
    ingredients = {}
    for rx, (tty, _) in concept.items():
        if tty == "IN":
            ingredients[rx] = {rx}
        elif links.get(rx):
            ingredients[rx] = set(links[rx])
    return concept, ingredients, {rx: synonyms[rx] for rx in concept if synonyms.get(rx)}


def read_fda_products(raw, source):
    """[{id, name, generic, substances, category, application}] from one pinned FDA NDC Directory archive (current or excluded)."""
    with ZipFile(vocab.checked(raw, source)) as z:
        lines = z.read(vocab.member(z, r"^products?(_excluded)?\.txt$")).decode("latin-1").splitlines()
    head = lines[0].split("\t")
    out = []
    for line in lines[1:]:
        f = dict(zip(head, line.split("\t")))
        out.append({"id": f.get("PRODUCTID", "").strip(), "name": f.get("PROPRIETARYNAME", "").strip(),
                    "generic": f.get("NONPROPRIETARYNAME", "").strip(), "substances": f.get("SUBSTANCENAME", "").strip(),
                    "category": f.get("MARKETINGCATEGORYNAME", "").strip().upper(),
                    "application": f.get("APPLICATIONNUMBER", "").strip().upper()})
    return out


class Names:
    """Token-run dictionary from names to ingredient RxCUI sets.

    in_name maps each RxNorm ingredient RxCUI to its name. entries are
    (text, ingredient RxCUIs, kind) with kind one of RANK; the curated
    ABBREVIATIONS are added here. load_names builds both from the pinned files.
    """

    def __init__(self, in_name, entries, abbreviations=ABBREVIATIONS):
        self.in_name = dict(in_name)
        by_name = defaultdict(set)
        for rx, name in self.in_name.items():
            by_name[name.lower()].add(rx)
        self.in_by_name = {n: rxs.pop() for n, rxs in by_name.items() if len(rxs) == 1}
        self.diluents = frozenset(self.in_by_name[n] for n in DILUENT_NAMES if n in self.in_by_name)
        ringers = [self.in_by_name.get(n) for n in RINGERS_NAMES]
        self.ringers = frozenset(ringers) if all(ringers) else None
        self.product_ingredients = {}  # FDA PRODUCTID -> ingredients borrowed by application (see load_names)
        self.substance_map = {}
        candidates = defaultdict(lambda: defaultdict(set))  # key -> rank -> {frozenset}
        self.kinds = {}

        def add(text, ins, kind):
            key = tuple(tokens(text))
            while len(key) > 1 and key[-1] in ("USP", "NF"):
                key = key[:-1]
            if not key or not ins:
                return
            if " ".join(key).lower() in STOP:
                return
            if kind != "abbrev" and all(len(t) < (4 if len(key) == 1 else 3) for t in key if t.isalpha()):
                return
            if key[0] in UNITS or any(t in EXCLUDE for t in key) or all(t.isdigit() or t in FORMS or t in UNITS for t in key):
                return
            ins = frozenset(ins)
            candidates[key][RANK[kind]].add(ins)
            if RANK[kind] < RANK.get(self.kinds.get((key, ins)), 99):
                self.kinds[(key, ins)] = kind

        for text, ins, kind in entries:
            add(text, ins, kind)
        for term, names in sorted(abbreviations.items()):
            ins = set()
            for n in names:
                if n not in self.in_by_name:
                    raise ValueError(f"abbreviation {term!r}: no RxNorm ingredient named {n!r}")
                ins.add(self.in_by_name[n])
            add(term, ins, "abbrev")
        # Keep the best-ranked reading; drop a name with two readings at that rank.
        self.table, self.ambiguous = {}, []
        for key, ranks in sorted(candidates.items()):
            best = min(ranks)
            if len(ranks[best]) == 1:
                ins = next(iter(ranks[best]))
                self.table[key] = (ins, self.kinds[(key, ins)])
            else:
                self.ambiguous.append(" ".join(key))
        self.maxlen = max(len(k) for k in self.table)
        self.weak = {tuple(tokens(w)) for w in WEAK} | {tuple(tokens(w)) for w in ABBREVIATION_WEAK}
        # Prefix index over first words, for truncated names.
        first = defaultdict(set)
        for key, (ins, kind) in self.table.items():
            if key[0].isalpha() and kind in ("in", "pin", "salt", "bn"):
                first[key[0]].add(ins)
        self.first_words = sorted(first)
        self.first_sets = first
        self.all_tokens = {t for key in self.table for t in key}

    def substances(self, text):
        """RxNorm ingredient RxCUIs for an FDA SUBSTANCENAME list ('A; B'), or None if any part fails to map."""
        out = set()
        for part in [p.strip() for p in (text or "").split(";") if p.strip()]:
            rx = self.substance_map.get(part)
            if rx is None:
                rx = self._substance(part)
                self.substance_map[part] = rx
            if not rx:
                return None
            out.add(rx)
        return out or None

    def _substance(self, part):
        words = tokens(_ROMAN_HYDRATE.sub(" ", part.upper()))
        while words:
            name = " ".join(words).lower()
            if name in self.in_by_name:
                return self.in_by_name[name]
            if words[-1] in SALT_WORDS:
                words = words[:-1]
            elif words[0] in SALT_WORDS and len(words) > 1:
                words = words[1:]
            else:
                return ""
        return ""

    def prefix(self, token):
        """The ingredient set of the single name family that token begins, or None.

        A truncated word (HYDROCOD) or the whole first word of multi-word names
        (CHOLESTYRAMINE for cholestyramine resin) matches when every name it
        begins has the same ingredients. Other words found inside names do not.
        """
        if (len(token) < PREFIX_MIN or not token.isalpha() or token in PREFIX_STOP
                or token in FORMS or token in UNITS or token in EXCLUDE):
            return None
        if token in self.all_tokens and token not in self.first_sets:
            return None
        i = bisect_left(self.first_words, token)
        sets = set()
        while i < len(self.first_words) and self.first_words[i].startswith(token):
            sets |= self.first_sets[self.first_words[i]]
            i += 1
            if len(sets) > 1:
                return None
        return next(iter(sets)) if len(sets) == 1 else None

    def vehicle(self, ins):
        """True when an ingredient set is only a diluent or vehicle (saline, dextrose, water, lactated Ringer's)."""
        return bool(ins) and (ins <= self.diluents or ins == self.ringers)

    def match(self, text, marker, descriptor=False):
        """(ingredients, [(term, kind)], reason) for one description; ingredients is empty when nothing links.

        descriptor=True reads a public descriptor (a HCPCS long descriptor, an
        FDA product name) rather than a hospital description: the lab,
        procedure and supply words and the diluent_only rule do not apply
        ("Injection, hydromorphone ... (loading dose for infusion pump)").
        """
        toks = tokens(text)
        if not toks:
            return frozenset(), [], "empty"
        if not descriptor and any(t in EXCLUDE for t in toks):
            return frozenset(), [], "excluded"
        strength = "%" in toks or any(
            toks[i][0].isdigit() and (toks[i + 1] in UNITS or (toks[i + 1] in ("MILLION", "MIL") and i + 2 < len(toks) and toks[i + 2] in UNITS))
            for i in range(len(toks) - 1))
        form = any(t in FORMS for t in toks)
        if not (strength or form or marker):
            return frozenset(), [], "no_context"
        found, i, weak_only = [], 0, []
        while i < len(toks):
            for size in range(min(self.maxlen, len(toks) - i), 0, -1):
                key = tuple(toks[i:i + size])
                hit = self.table.get(key)
                if hit and key in DEXTROSE_SHORT and (
                        (i > 0 and toks[i - 1] in ("VIT", "VITAMIN"))
                        or (i + size < len(toks) and toks[i + size] in ("MCG", "IU", "UNIT", "UNITS"))):
                    continue  # VITAMIN D 50 MCG is not dextrose 50%
                if hit:
                    found.append((key, hit[0], hit[1], i + size))
                    i += size
                    break
            else:
                ins = self.prefix(toks[i]) if strength else None
                if ins:
                    found.append(((toks[i],), ins, "prefix", i + 1))
                i += 1
        kept = []
        for key, ins, kind, end in found:
            if end < len(toks) and toks[end] == "FREE":  # SUGAR FREE, PHENYLALANINE FREE: the name is absent
                continue
            if key in self.weak and not (strength or marker):
                weak_only.append(key)
                continue
            kept.append((key, ins, kind))
        if kept and any(t in VACCINE_WORDS for t in toks) and all(" ".join(k) in EXCIPIENTS for k, _, _ in kept):
            return frozenset(), [], "vaccine_diluent"
        if not kept:
            return frozenset(), [], ("weak_without_strength" if weak_only else "no_name")
        terms = [(" ".join(k), kind) for k, _, kind in kept]
        if not descriptor and all(self.vehicle(ins) for _, ins, _ in kept) and self.other_words(toks, found):
            return frozenset(), terms, "diluent_only"
        ingredients = frozenset().union(*(ins for _, ins, _ in kept))
        return ingredients, terms, "linked"

    @staticmethod
    def other_words(toks, found):
        """Words of three or more letters that no dictionary name covers and that are not forms, units or vehicle words."""
        covered = set()
        for key, _, _, end in found:
            covered.update(range(end - len(key), end))
        return [t for j, t in enumerate(toks) if j not in covered and t.isalpha() and len(t) >= 3
                and t not in FORMS and t not in UNITS and t not in VEHICLE_WORDS]


def load_names(raw, sources):
    """Names from the pinned RxNorm release and FDA NDC Directory archives in sources."""
    rx_source = next(s for s in sources if s["kind"] == "rxnorm")
    concept, ingredients, synonyms = read_rxnorm_names(raw, rx_source)
    in_name = {rx: name for rx, (tty, name) in concept.items() if tty == "IN"}
    entries = []
    for rx, (tty, name) in sorted(concept.items()):
        ins = ingredients.get(rx)
        if not ins or tty == "MIN":
            continue
        kind = {"IN": "in", "PIN": "pin", "BN": "bn"}[tty]
        entries.append((name, ins, kind))
        entries.extend((syn, ins, kind) for syn in synonyms.get(rx, ()))
        if tty in ("IN", "PIN"):
            entries.extend((variant, ins, "salt") for variant in salt_variants(name))
    # FDA proprietary names whose substances all map to RxNorm ingredients. Excluded (delisted)
    # products carry no substance names, so they borrow those of products under the same application.
    mapper = Names(in_name, [(n, {rx}, "in") for rx, n in in_name.items()], abbreviations={})
    products = [p for s in sources if s["kind"] == "fda_ndc" for p in read_fda_products(raw, s)]
    by_application = defaultdict(set)
    for p in products:
        if p["substances"] and p["application"]:
            by_application[p["application"]].add(p["substances"])
    brand_sets = defaultdict(list)
    for p in products:
        if p["category"] not in ("NDA", "BLA", "ANDA", "NDA AUTHORIZED GENERIC") or not p["name"]:
            continue
        if p["substances"]:
            ins = mapper.substances(p["substances"])
        else:
            sets = [mapper.substances(t) for t in sorted(by_application.get(p["application"], ()))]
            ins = frozenset.intersection(*map(frozenset, sets)) if sets and all(sets) else None
        if ins:
            brand_sets[tuple(tokens(p["name"]))].append(frozenset(ins))
    for key, sets in sorted(brand_sets.items()):
        common = frozenset.intersection(*sets)
        if common and not (len(key) == 1 and len(key[0]) < 5):
            entries.append((" ".join(key), common, "fda_brand"))
    names = Names(in_name, entries)
    names.product_ingredients = borrowed_ingredients(products, mapper)
    return names


def borrowed_ingredients(products, mapper):
    """{PRODUCTID: ingredients} for FDA products without substance names (most excluded products).

    Such a product borrows the ingredients common to the products under the
    same NDA, ANDA or BLA that do name substances. Monograph and unapproved
    "applications" are shared by unrelated products, so they are not used.
    """
    by_application = defaultdict(set)
    for p in products:
        if p["substances"] and APPLICATION.fullmatch(p["application"]):
            by_application[p["application"]].add(p["substances"])
    out = {}
    for p in products:
        if p["substances"] or not p["id"] or not APPLICATION.fullmatch(p["application"]):
            continue
        sets = [mapper.substances(t) for t in sorted(by_application.get(p["application"], ()))]
        if sets and all(sets):
            common = frozenset.intersection(*map(frozenset, sets))
            if common:
                out[p["id"]] = common
    return out


def salt_variants(name):
    """Abbreviated spellings of a multi-word name whose words are salts: POTASSIUM CHLORIDE -> POTASSIUM CHL, K CL ..."""
    words = tokens(name)
    if len(words) < 2 or not any(w in SALT_ABBREV for w in words):
        return []
    out = [[]]
    for w in words:
        options = (w,) + SALT_ABBREV.get(w, ())
        out = [prefix + [o] for prefix in out for o in options]
        if len(out) > 64:
            return []
    return sorted({" ".join(v) for v in out} - {" ".join(words)})


# Rows ----------------------------------------------------------------------------------

STATE = {}


def init_state(**kwargs):
    STATE.update(kwargs)


def drug_hcpcs(code):
    """('named', descriptor) | ('noc', None) | ('product', None) | None for one HCPCS/CPT code string.

    'product' marks a skin substitute or wound matrix (Q4100-Q4399): listed in
    the ASP files but not a drug.
    """
    cache = STATE["hcpcs_cache"]
    if code in cache:
        return cache[code]
    v, partb = STATE["v"], STATE["partb"]
    kind, text = hcpcs_shape(code)
    out = None
    if kind == "level2" and non_drug_product(text):
        out = ("product", None)
    elif kind == "level2":
        rec = v.hcpcs.get(text)
        desc = rec["long"] if rec else ""
        drug = (text[0] == "J" or text in v.asp_quarters or text in partb or "A9500" <= text <= "A9999"
                or "Q9950" <= text <= "Q9999" or re.match(r"(injection|inj)\b(?! procedure)", desc, re.I) is not None)
        if drug:
            noc = re.search(r"not otherwise (classified|specified)|unclassified|\bNOC\b|not elsewhere classified", desc, re.I)
            out = ("noc", None) if (noc or not rec) else ("named", desc)
    elif kind in ("level1", "level1_padded"):
        if text in v.asp_quarters or text in partb:
            out = ("named", partb[text]) if text in partb else ("noc", None)
    cache[code] = out
    return out


def ndc_link(code):
    """(outcome, ndc11, ingredients, via) for one reported NDC."""
    cache = STATE["ndc_cache"]
    if code in cache:
        return cache[code]
    v = STATE["v"]
    outcome, ndc, shape = resolve_ndc(code, v.listed_ndc)
    ins, via = set(), None
    if outcome == "valid":
        rx = v.rx["ndc"].get(ndc, ())
        for c in rx:
            ins |= v.rx["ingredients"](c)
        pid = v.fda_packages.get(ndc)
        fda = pid in v.fda_products if pid else False
        if ins:
            via = "ndc_rxnorm"
        elif fda:
            via, ins = fda_product_ingredients(pid)
        elif any(drug_hcpcs(h) and drug_hcpcs(h)[0] == "named" for h in v.crosswalk_ndc.get(ndc, ())):
            via = "ndc_crosswalk"
    elif outcome == "unlisted" and STATE.get("history") is not None:
        via, ins = history_link(code)
    out = (outcome, ndc, frozenset(ins), via, shape)
    cache[code] = out
    return out


def fda_product_ingredients(pid):
    """(via, ingredients) for an FDA NDC Directory product.

    Substance names map to RxNorm ingredients when they can. A product without
    them (most excluded products) borrows the ingredients of products under
    its NDA, ANDA or BLA; failing that, its FDA proprietary and nonproprietary
    names are matched against the dictionary.
    """
    names, product = STATE["names"], STATE["v"].fda_products[pid]
    if product.get("substancename"):
        return "ndc_fda", names.substances(product["substancename"]) or set()
    if pid in names.product_ingredients:
        return "ndc_fda_application", set(names.product_ingredients[pid])
    for text in (product.get("proprietaryname"), product.get("nonproprietaryname")):
        ins = names.match(text or "", True, descriptor=True)[0]
        if ins:
            return "ndc_fda_name", set(ins)
    return "ndc_fda", set()


def history_link(code):
    """('history_fda' | 'history_rxnav', ingredients) or (None, set()) for an unlisted NDC."""
    from vocab_extra import ndc_history
    from normalize import ndc_candidates
    shape, cands = ndc_candidates(code)
    if shape == "short":
        cands = cands[:1]
    hits = [(c, ndc_history.resolve(STATE["history"], c)) for c in cands]
    hits = [(c, m) for c, m in hits if m]
    if len(hits) != 1:
        return None, set()
    _, meaning = hits[0]
    names = STATE["names"]
    STATE.setdefault("history_meanings", {})[code] = {
        k: meaning.get(k) for k in ("source", "rxnav_status", "rxcui", "listing", "fda_unfinished_product")}
    if "fda_unfinished_product" in meaning:
        # FDA text (a U.S. government work): substances, else the nonproprietary name.
        ins = names.substances(meaning.get("substances") or "") or set(names.match(meaning["name"], True, descriptor=True)[0])
        via = "history_fda"
    else:
        # RxNav: only RxNorm ingredient RxCUIs from historystatus. Concept names are never matched:
        # ALIEN names come from other vocabularies (some proprietary), and devices carry ingredient words.
        ins = {i["rxcui"] for i in meaning.get("ingredients") or ()}
        via = "history_rxnav"
    # A history entry that yields no ingredient (a bandage, a compounding base) does not name a drug.
    return (via, set(ins)) if ins else (None, set())


def description_and_drug_type(meta, row, cols):
    if meta["format"] == "json":
        item = row["v"] if isinstance(row["v"], dict) else json.loads(row["v"])
        drug = item.get("drug_information") or {}
        return str(item.get("description") or ""), str(drug.get("type") or "").strip()
    v = row["v"]
    d = v[cols[0]] if cols[0] is not None and cols[0] < len(v) else ""
    t = v[cols[1]] if cols[1] is not None and cols[1] < len(v) else ""
    return str(d or ""), str(t or "").strip()


def sample_key(kind, file_id, n):
    return sha256(f"{SAMPLES[kind][1]}|{file_id}|{n}".encode()).hexdigest()


def keep_sample(heap, kind, file_id, n, item):
    """Keep the SAMPLES[kind] rows with the smallest seeded keys (a uniform random sample)."""
    k = int(sample_key(kind, file_id, n)[:15], 16)
    if len(heap) < SAMPLES[kind][0]:
        heapq.heappush(heap, (-k, n, item))
    elif -heap[0][0] > k:
        heapq.heapreplace(heap, (-k, n, item))


def agreement(name_ins, code_ins):
    return "subset" if name_ins <= code_ins else ("overlap" if name_ins & code_ins else "disjoint")


def scan(job):
    file_id, folder, part_path = job
    names = STATE["names"]
    meta = json.loads(gzip.decompress((folder / "meta.json.gz").read_bytes()))
    cols = (None, None)
    if meta["format"] != "json":
        lowered = [c.strip().lower().replace(" ", "") for c in meta["columns"]]
        desc = next((i for i, c in enumerate(lowered) if c in ("description", "chargedescription")), None)
        dtype = next((i for i, c in enumerate(lowered) if c == "drug_type_of_measurement"), None)
        cols = (desc, dtype)
    counts, via_rows, kinds = Counter(), Counter(), Counter()
    name_ins, agree = Counter(), Counter()
    unlinked, vehicle_top = Counter(), Counter()
    ndc_occ = defaultdict(lambda: [None, 0, None, None])  # code -> [outcome, rows, history via, history source]
    samples = {"name": [], "history": []}
    cache = {}
    lines = []
    for shard in sorted((folder / "rows").iterdir()):
        for row in json.loads(gzip.decompress(shard.read_bytes()))["rows"]:
            counts["rows"] += 1
            text, dtype = description_and_drug_type(meta, row, cols)
            service, marker, product = False, False, False
            code_ins, hist_ins, vias, history_shapes, history_codes = set(), set(), [], set(), []
            for entry in row.get("c") or ():
                code, system = (entry, "") if isinstance(entry, str) else (entry[0], entry[1] if len(entry) > 1 else "")
                system = system_key(system)
                if system == "NDC":
                    outcome, ndc, ins, via, shape = ndc_link(code)
                    # A 7-9 digit code that no list holds is often a charge code typed as an NDC: a weak marker only.
                    marker = True if (outcome == "valid" or shape != "short" or marker is True) else (marker or "rc")
                    occ = ndc_occ[code]
                    occ[0], occ[1], occ[2] = outcome, occ[1] + 1, via
                    if via:
                        vias.append(via)
                        if via.startswith("history"):
                            hist_ins |= ins
                            history_shapes.add(shape)
                            history_codes.append(code)
                            occ[3] = (STATE.get("history_meanings") or {}).get(code, {}).get("source")
                        else:
                            code_ins |= ins
                elif system in HCPCS_SYSTEMS:
                    d = drug_hcpcs(code)
                    if d and d[0] == "product":
                        product, service = True, True  # a skin substitute: not a drug
                    elif d:
                        marker = True
                        if d[0] == "named":
                            vias.append("hcpcs")
                            code_ins |= names.match(d[1], True, descriptor=True)[0]
                    elif hcpcs_shape(code)[0] != "malformed":
                        service = True
                elif system == "RC":
                    rc = revenue_code(code)
                    if rc and PHARMACY_RC.fullmatch(rc):
                        marker = marker or "rc"
                elif system in SERVICE_SYSTEMS:
                    service = True
            weak_marker = bool(dtype) or marker == "rc"
            if service and marker in ("rc", False):
                marker = False
                weak_marker = False
            service = service and marker is not True  # an NDC or drug code makes it a drug row whatever else it reports
            has_marker = bool(marker) or weak_marker
            key = (text, has_marker)
            if key not in cache:
                cache[key] = names.match(text, has_marker) if not service else (frozenset(), [], "service")
            ins, terms, reason = cache[key]
            code_vias = [x for x in vias if not x.startswith("history")]
            disjoint = bool(hist_ins and ins and not (ins & hist_ins))
            if code_ins:
                cat = "code"
            elif hist_ins and not disjoint:
                cat = "history"
            elif ins and not hist_ins:
                cat = "name"
            elif code_vias:
                cat = "code_no_ingredient"
            elif has_marker or hist_ins:
                cat = "unlinked"
                reason = "history_disjoint" if disjoint else reason
            else:
                if product:
                    counts["non_drug_product_rows"] += 1
                continue
            counts["drug_like"] += 1
            counts[cat] += 1
            counts["marker_" + ("yes" if has_marker else "no") + "_" + cat] += 1
            for x in sorted(set(vias)):
                via_rows[x] += 1
            if cat == "name":
                if code_vias:
                    counts["name_with_code_no_ingredient"] += 1
                for _, kind in terms:
                    kinds[kind] += 1
                for rx in ins:
                    name_ins[rx] += 1
                if names.vehicle(ins):
                    counts["name_vehicle_only"] += 1
                    vehicle_top[text.strip()] += 1
                keep_sample(samples["name"], "name", file_id, row["n"], {
                    "file": file_id, "n": row["n"], "description": text, "terms": [t for t, _ in terms],
                    "kinds": [kd for _, kd in terms], "ingredients": sorted(ins), "code_via": sorted(set(code_vias)) or None})
            if cat == "history":
                keep_sample(samples["history"], "history", file_id, row["n"], {
                    "file": file_id, "n": row["n"], "description": text, "ndc": history_codes,
                    "meanings": [STATE.get("history_meanings", {}).get(c) for c in history_codes],
                    "ingredients": sorted(hist_ins), "name_ingredients": sorted(ins)})
            if cat == "unlinked":
                unlinked[(text.strip(), reason)] += 1
                counts["unlinked_reason_" + reason] += 1
            if hist_ins and not code_ins:
                # The name rule as a check on history links, by NDC shape.
                for shape in sorted(history_shapes):
                    agree[f"history_{shape}_rows"] += 1
                    if ins:
                        agree[f"history_{shape}_" + agreement(ins, hist_ins)] += 1
            if cat == "code" and ins:
                # Agreement of the name rule with code meanings on rows that have both.
                agree["both"] += 1
                agree[agreement(ins, code_ins)] += 1
            out_ins = sorted({"code": code_ins, "history": hist_ins, "name": ins}.get(cat, ()))
            lines.append(json.dumps({"f": file_id, "n": row["n"], "cat": cat, "via": sorted(set(vias)) or None,
                                     "ing": out_ins, "terms": [t for t, _ in terms] if cat == "name" else None,
                                     "reason": reason if cat == "unlinked" else None},
                                    separators=(",", ":"), sort_keys=True))
    body = ("\n".join(lines) + "\n").encode() if lines else b""
    part_path.write_bytes(gzip.compress(body, mtime=0))
    if counts["rows"] != meta["row_count"]:
        raise ValueError(f"{file_id}: read {counts['rows']} rows, metadata says {meta['row_count']}")
    return {"file": file_id, "counts": dict(counts), "via": dict(via_rows), "kinds": dict(kinds),
            "name_ingredients": dict(name_ins), "agreement": dict(agree), "unlinked_top": unlinked.most_common(200),
            "vehicle_top": vehicle_top.most_common(200),
            "samples": {k: [item for _, _, item in heap] for k, heap in samples.items()},
            "ndc_occurrences": dict(ndc_occ), "part_sha256": sha256(body).hexdigest()}


# Run -----------------------------------------------------------------------------------------

def pct(a, b):
    return round(100 * a / b, 2) if b else None


def shares(c, prefix, denominator):
    """Coverage shares for one set of category counts (c[prefix + category])."""
    n = {k: c[prefix + k] for k in CATEGORIES}
    linked = n["code"] + n["history"] + n["name"]
    return {"code": pct(n["code"], denominator), "code_or_history": pct(n["code"] + n["history"], denominator),
            "ingredient_linked": pct(linked, denominator),
            "code_no_ingredient": pct(n["code_no_ingredient"], denominator),
            "any_link": pct(linked + n["code_no_ingredient"], denominator), "unlinked": pct(n["unlinked"], denominator)}


def run(args):
    out = args.out
    if (out / "links.jsonl.gz").exists():
        raise SystemExit("OUT_DIR already holds a run; choose a new one")
    out.mkdir(parents=True, exist_ok=True)
    (out / "parts").mkdir(exist_ok=True)
    from build import Vocabulary
    import csv
    sources = vocab.load_sources()["sources"]
    v = Vocabulary(args.raw)
    names = load_names(args.raw, sources)
    partb_source = next(s for s in sources if s["kind"] == "partb_spending")
    with open(vocab.checked(args.raw, partb_source), newline="", encoding="latin-1") as fh:
        partb = {r["HCPCS_Cd"].strip().upper(): r["Gnrc_Name"].strip() for r in csv.DictReader(fh) if r["Gnrc_Name"].strip()}
    history, extra_sources = None, []
    if args.ndc_extra:
        sys.path.insert(0, str(HERE))
        from vocab_extra import ndc_history
        extra_sources = ndc_history.load_sources()
        history = ndc_history.load(args.ndc_extra, extra_sources)
    listing = json.loads((HERE / "price-files.json").read_text())
    roots = [args.archive, *args.extra_archive]
    jobs = []
    for f in listing["files"]:
        folder = next((r / "files" / f["sha256"] for r in roots if (r / "files" / f["sha256"]).is_dir()), None)
        if folder is None:
            raise SystemExit(f"{f['id']}: not in any archive root")
        jobs.append((f["id"], folder, out / "parts" / f"{f['id']}.jsonl.gz"))
    init_state(v=v, names=names, partb=partb, history=history, hcpcs_cache={}, ndc_cache={}, history_meanings={})
    jobs.sort(key=lambda j: -sum(p.stat().st_size for p in (j[1] / "rows").iterdir()))  # largest first
    ctx = multiprocessing.get_context("fork")
    with ProcessPoolExecutor(args.jobs, mp_context=ctx) as pool:
        results = {r["file"]: r for r in pool.map(scan, jobs)}
    order = [f["id"] for f in listing["files"]]
    with open(out / "links.jsonl.gz", "wb") as fh:
        for fid in order:
            fh.write((out / "parts" / f"{fid}.jsonl.gz").read_bytes())
    for fid in order:
        (out / "parts" / f"{fid}.jsonl.gz").unlink()
    (out / "parts").rmdir()
    links_digest = sha256("".join(results[f]["part_sha256"] for f in order).encode()).hexdigest()

    total, via, kinds, name_ins, agree = Counter(), Counter(), Counter(), Counter(), Counter()
    by_file = {}
    meta_by_id = {f["id"]: f for f in listing["files"]}
    for fid in order:
        r = results[fid]
        c = Counter(r["counts"])
        total.update(c)
        via.update(r["via"])
        kinds.update(r["kinds"])
        name_ins.update(r["name_ingredients"])
        agree.update(r["agreement"])
        by_file[fid] = {"hospital": meta_by_id[fid]["name"], "rows": c["rows"], "drug_rows": c["drug_like"],
                        **{k: c[k] for k in CATEGORIES},
                        "code_pct": pct(c["code"], c["drug_like"]),
                        "ingredient_linked_pct": pct(c["code"] + c["history"] + c["name"], c["drug_like"])}
    total.update({"all_" + k: total[k] for k in CATEGORIES})
    marker_rows = sum(total[f"marker_yes_{k}"] for k in CATEGORIES)
    # NDC occurrences (file, code as reported), as build.py counts them.
    occ = Counter()
    for fid in order:
        for code, (outcome, rows, hvia, hsource) in results[fid]["ndc_occurrences"].items():
            occ[f"{outcome}_occurrences"] += 1
            occ[f"{outcome}_rows"] += rows
            if outcome == "unlisted" and hvia:
                occ[f"unlisted_resolved_{hvia}_occurrences"] += 1
                occ[f"unlisted_resolved_{hvia}_rows"] += rows
                occ[f"unlisted_resolved_source_{hsource}_occurrences"] += 1
    in_names = names.in_name
    ingredient_linked = total["code"] + total["history"] + total["name"]
    aggregate = {
        "version": 2,
        "inputs": {"sources": [{"id": s["id"], "sha256": s["sha256"]} for s in sources if s["kind"] in ("rxnorm", "fda_ndc", "hcpcs", "asp_crosswalk", "partb_spending")],
                   "ndc_extra": [{k: s.get(k) for k in ("id", "sha256", "manifest_sha256", "answers")} for s in extra_sources] or None,
                   "price_files_sha256": sha256((HERE / "price-files.json").read_bytes()).hexdigest(),
                   "files_read": len(order), "links_sha256": links_digest,
                   "dictionary": {"names": len(names.table), "ambiguous_dropped": len(names.ambiguous),
                                  "fda_products_with_borrowed_ingredients": len(names.product_ingredients)}},
        "totals": {"rows": total["rows"], "drug_rows": total["drug_like"], "drug_rows_with_marker": marker_rows,
                   "drug_rows_by_name_only": total["drug_like"] - marker_rows,
                   **{k: total[k] for k in CATEGORIES}, "ingredient_linked": ingredient_linked,
                   "name_with_code_no_ingredient": total["name_with_code_no_ingredient"],
                   "name_vehicle_only": total["name_vehicle_only"],
                   "non_drug_product_rows": total["non_drug_product_rows"],
                   "unlinked_by_reason": {k.removeprefix("unlinked_reason_"): n for k, n in sorted(total.items())
                                          if k.startswith("unlinked_reason_")}},
        "coverage_pct": {
            "headline": "marker_drug_rows.ingredient_linked",
            "marker_drug_rows": shares(total, "marker_yes_", marker_rows),
            "all_drug_rows": shares(total, "all_", total["drug_like"])},
        "code_links_rows": dict(sorted(via.items())),
        "name_links": {"term_kinds": dict(sorted(kinds.items())),
                       "top_ingredients": [{"rxcui": rx, "name": in_names.get(rx), "rows": n}
                                           for rx, n in sorted(name_ins.items(), key=lambda x: (-x[1], x[0]))[:60]],
                       "agreement_with_codes": {k: n for k, n in sorted(agree.items()) if not k.startswith("history_")}},
        "history_links": {"agreement_with_names": {k.removeprefix("history_"): n for k, n in sorted(agree.items())
                                                   if k.startswith("history_")}},
        "ndc_occurrences": dict(sorted(occ.items())),
        "by_file": by_file,
    }
    for kind, (size, _) in SAMPLES.items():
        items = sorted((item for r in results.values() for item in r["samples"][kind]),
                       key=lambda it: sample_key(kind, it["file"], it["n"]))[:size]
        for item in items:
            item["ingredient_names"] = [in_names.get(rx, rx) for rx in item["ingredients"]]
            if "name_ingredients" in item:
                item["name_ingredient_names"] = [in_names.get(rx, rx) for rx in item["name_ingredients"]]
        (out / SAMPLE_FILES[kind]).write_text("".join(json.dumps(i, sort_keys=True, ensure_ascii=False) + "\n" for i in items))
    top, vehicles = Counter(), Counter()
    for r in results.values():
        for (text, reason), n in r["unlinked_top"]:
            top[(text, reason)] += n
        for text, n in r["vehicle_top"]:
            vehicles[text] += n
    (out / "unlinked-top.jsonl").write_text("".join(
        json.dumps({"description": t, "reason": reason, "rows": n}, ensure_ascii=False) + "\n" for (t, reason), n in top.most_common(3000)))
    (out / "vehicle-links-top.jsonl").write_text("".join(
        json.dumps({"description": t, "rows": n}, ensure_ascii=False) + "\n" for t, n in vehicles.most_common(2000)))
    (out / "aggregate.json").write_text(json.dumps(aggregate, indent=1, sort_keys=True, ensure_ascii=False) + "\n")
    (out / "receipt.json").write_text(json.dumps({"links_sha256": links_digest, "files": len(order),
                                                  "drug_rows": total["drug_like"], "ndc_extra": bool(history)}, indent=1) + "\n")
    print(json.dumps({"totals": aggregate["totals"], "coverage_pct": aggregate["coverage_pct"]}, indent=1))


def hand_check(out, kind, path, method):
    sample = {(i["file"], i["n"]) for i in map(json.loads, (out / SAMPLE_FILES[kind]).read_text().splitlines())}
    verdicts = [json.loads(line) for line in path.read_text().splitlines() if line.strip()]
    if {(v["file"], v["n"]) for v in verdicts} != sample or len(verdicts) != len(sample):
        raise SystemExit(f"{kind} verdicts do not cover the sample exactly")
    counts = Counter(v["verdict"] for v in verdicts)
    if set(counts) - {"correct", "partial", "wrong"}:
        raise SystemExit(f"unknown verdicts {set(counts)}")
    n = len(verdicts)
    return {"sample": n, "seed": SAMPLES[kind][1], "method": method,
            "correct": counts["correct"], "partial": counts["partial"], "wrong": counts["wrong"],
            "precision_pct": pct(counts["correct"] + counts["partial"], n), "strict_precision_pct": pct(counts["correct"], n)}


def publish(args):
    aggregate = json.loads((args.out / "aggregate.json").read_text())
    aggregate["name_links"]["hand_check"] = hand_check(
        args.out, "name", args.verdicts,
        "seeded uniform random sample of name-linked rows, each judged by reading the description; "
        "a link that names only a diluent while the description names another drug counts as wrong")
    if args.history_verdicts:
        aggregate["history_links"]["hand_check"] = hand_check(
            args.out, "history", args.history_verdicts,
            "seeded uniform random sample of history-linked rows, each judged by comparing the history ingredients "
            "with the row's description")
    PUBLIC.write_text(json.dumps(aggregate, indent=1, sort_keys=True, ensure_ascii=False) + "\n")
    print(json.dumps({k: aggregate[k].get("hand_check") for k in ("name_links", "history_links")}, indent=1))


def main():
    cli = argparse.ArgumentParser()
    sub = cli.add_subparsers(dest="command", required=True)
    r = sub.add_parser("run")
    r.add_argument("raw", type=Path)
    r.add_argument("archive", type=Path)
    r.add_argument("out", type=Path)
    r.add_argument("--extra-archive", type=Path, action="append", default=[])
    r.add_argument("--ndc-extra", type=Path, help="raw root holding the archives and cache in drugs/sources-ndc-extra.json")
    r.add_argument("--jobs", type=int, default=8)
    p = sub.add_parser("publish")
    p.add_argument("out", type=Path)
    p.add_argument("verdicts", type=Path, help="hand verdicts for sample-names.jsonl")
    p.add_argument("--history-verdicts", type=Path, help="hand verdicts for sample-history.jsonl")
    args = cli.parse_args()
    run(args) if args.command == "run" else publish(args)


if __name__ == "__main__":
    main()
