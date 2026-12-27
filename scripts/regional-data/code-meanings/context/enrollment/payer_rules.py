"""Rules that map hospital payer and plan names to public enrollment groups.

Names only. A name is mapped when its words identify one insurer and one line of business that a
public enrollment file counts. Everything else is listed as unclear, with the reason.
"""
import re

# Insurer rules, first match wins. Ids follow ../../../hospital-payers/payers.json where one exists.
PAYER_RULES = [
    # Program and network names that contain an insurer's name come first.
    # A filed Penn Global Medicine payer can contain "United" in a country name.
    (r"^pgm - (?:royal )?embassy\b", "international-patients"),
    (r"workers|worker['’]s comp|wc corvel|mva insurance|\bpip\b|\bautomobile network\b", "workers-comp-auto"),
    (r"^aetna rental network\b|^humana choice ?care\b", "rental-network"),
    (r"^blue (cross|shield) - (?!pa |nj )|^blue cross - pa \(capital\)", "blue-plan-out-of-area"),
    (r"\badministrators?\b", "tpa-or-employer"),  # an administrator plan has no public enrollment
    (r"\bgeha\b", "tpa-or-employer"),
    (r"optum va ccn|va[ _]champus|tricare|champus|\bva\b|veterans|us family health plan|wtc health program",
     "military-va"),
    (r"optum ?/? ?urn|urn-|cancer resource services|transplant|lifesource|bqct|blue quality centers|paired kidney",
     "specialty-network"),
    # Philadelphia's HealthChoices behavioral health plan. Hospitals also file it under the city's name.
    (r"\bcbh\b|community behavioral health|city of philadelphia behavioral", "community-behavioral-health"),
    (r"united behavioral|beacon health|quest behavioral|penn behavioral|horizon behavioral|cigna behavioral|"
     r"compsych|managed health network|magellan",
     "behavioral-health"),
    (r"keystone health plan east|keystone hmo|keystone 65|independence|\bibc\b|personal choice|"
     r"blue cross - pa \(independence\)|bcbs of pennsylvania \(independence\)", "independence"),
    (r"keystone first|keystone mercy|keystone family|amerihealth caritas|^keystone \|", "amerihealth-caritas"),
    (r"amerihealth", "amerihealth"),
    (r"horizon|braven|omnia", "horizon"),
    (r"highmark|gateway|wholecare", "highmark"),
    (r"capital blue cross", "capital-blue-cross"),
    (r"aetna|coventry|health ?america|advantra", "aetna"),
    (r"healthspring|cigna", "cigna"),
    (r"pa health|pennsylvania health and wellness|allwell|ambetter|wellcare|fidelis|centene", "centene"),
    (r"wellpoint|amerigroup|anthem", "elevance"),
    (r"united ?health|\buhc\b|\bunited\b|oxford|optum", "unitedhealthcare"),
    (r"humana", "humana"),
    (r"geisinger", "geisinger"),
    (r"upmc", "upmc"),
    (r"jefferson health plan|health partners|jefferson health partners", "jefferson-health-plans"),
    (r"clover", "clover"),
    (r"devoted", "devoted"),
    (r"oscar", "oscar"),
    (r"kaiser", "kaiser"),
    (r"emblem", "emblem"),
    (r"provider partners", "provider-partners"),
    (r"longevity", "longevity"),
    (r"perennial", "perennial"),
    (r"innovage|new ?courtland", "innovage-life"),
    (r"inspira life", "inspira-life"),
    (r"life st\.? francis|pace-trinity|trinity health", "trinity-life"),
    (r"penn life|living independently for elders|\blife\b|\bpace\b", "pace-other"),
    # Today's Options was a Medicare Advantage private fee-for-service plan offered by Pyramid Life under a CMS contract:
    # https://webarchive.library.unt.edu/eot2008/20090114025218/http:/ruralhealth.hrsa.gov/RHC/TodaysOptions.htm
    # (a provider presentation from about 2007, archived from HRSA's site). No enrollment count is matched to it.
    (r"\btoday[’']?s options?\b", "todays-options"),
    (r"multiplan|private health ?care systems|\bphcs\b|beech street|devon|intergroup|integrated health plan|"
     r"intergrated health plan|qualcare|magnacare|first health|prime health|three rivers provider|"
     r"consumer health network|galaxy health|interlink|choice care|preferred health care|total care network|"
     r"first managed care|medrisk|olympus|allied trades|ie shaffer|tri-state|occunet",
     "rental-network"),
    (r"\belap\b|claims? ?watcher|webtpa|meritain|group pension|centivo|cfg|allies|personnel health|"
     r"princeton theological|nj carpenters|reedman", "tpa-or-employer"),
    (r"pgm -|penn global|international pfs|first health global|embassy", "international-patients"),
    (r"naphcare|primecare medical|point of comfort|point comfort|refugee", "correctional-or-program"),
    (r"self-pay|charity care|not adjusted|medigap|wissahickon hospice|hospice vna|la comunidad", "other"),
    (r"blue cross - |blue shield - |bcbs generic|other blue cross|^bcbs\b|^blue cross\b", "blue-plan-unspecified"),
    (r"^medicare\b|^managed medicare other|^managed other", "medicare-generic"),
    (r"pa medical assistance|^medicaid nj|managed medicaid", "medicaid-generic"),
]

PLAN_OVERRIDES = {"workers-comp-auto", "specialty-network"}

MEDICARE_WORDS = (r"medicare|\bmapd\b|d-?snp|dual|\bsnp\b|vip choice|assure premier|total care|advantra|"
                  r"braven|keystone 65|medicare adv|\btoday[’']?s options?\b")
MEDICAID_WORDS = (r"medicaid|\bchip\b|medical assistance|\bchc\b|community healthchoices|healthchoices|"
                  r"familycare|\bbetter health\b|nj health|community plan|keystone first(?! vip| chc medicare)|"
                  r"keystone family|keystone mercy|americhoice|"
                  r"\bcbh\b|community behavioral health|city of philadelphia behavioral")
# PPACA is the Affordable Care Act, like ACA. Filers write indemnity as "Indem_Trad", "Trad Indemnity" and
# "Traditional". The State Benefit Plan is New Jersey's State Health Benefits Program (SHBP).
COMMERCIAL_WORDS = (r"commercial|commerical|\bppaca\b|\baca\b|exchange|\bqhp\b|ambetter|indemnity|\bindem_|\btraditional|"
                    r"shbp|state benefit plan|pebtf|employee benefit")

# Payers named for a PACE program; a plan that says "commercial" outright is still commercial.
PACE_PAYERS = ("innovage-life", "inspira-life", "trinity-life", "pace-other")
PACE_WORDS = r"\bpace\b|\blife\b|living independently"
STATED_MEDICARE_WORDS = MEDICARE_WORDS + r"|med adv"
STATED_MEDICAID_WORDS = MEDICAID_WORDS + r"|managed medicaid|amerihealth caritas"


def stated_type(payer, plan):
    """The plan type the payer or plan text itself states: 'medicare' (also PACE/LIFE), 'medicaid', 'other'
    (commercial or exchange) or None when the text states none of them. Used where the insurer cannot be matched
    to an enrollment table: that does not make the plan type unknown."""
    text = norm(payer) + " | " + norm(plan)
    if payer_id(payer, plan) in PACE_PAYERS and re.fullmatch("commercial", norm(plan)):
        return "other", "commercial"
    for kind, words in (("medicare", STATED_MEDICARE_WORDS), ("medicare", PACE_WORDS),
                        ("medicaid", STATED_MEDICAID_WORDS), ("other", COMMERCIAL_WORDS)):
        m = re.search(words, text)
        if m:
            return kind, m.group(0)
    return None, None


# Medicare Advantage parent organisation (CMS CPSC "Parent Organization") for each insurer id.
MA_PARENT = {
    "independence": "Independence Health Group, Inc.",
    "amerihealth": "Independence Health Group, Inc.",
    "amerihealth-caritas": "Independence Health Group, Inc.",
    "aetna": "CVS Health Corporation",
    "cigna": "Health Care Service Corporation",
    "unitedhealthcare": "UnitedHealth Group, Inc.",
    "horizon": "Horizon Mutual Holdings, Inc",
    "highmark": "Highmark Health",
    "elevance": "Elevance Health, Inc.",
    "humana": "Humana Inc.",
    "geisinger": "Risant Health, Inc.",
    "upmc": "UPMC Health System",
    "centene": "Centene Corporation",
    "jefferson-health-plans": "Thomas Jefferson University",
    "clover": "Clover Health Holdings, Inc.",
    "devoted": "Devoted Health, Inc.",
    "provider-partners": "Rifkin Managed Care Holding, LLC",
    "capital-blue-cross": "CAPITAL BLUE CROSS",
    "longevity": "Longevity Health Founders, LLC",
    "perennial": "Perennial Consortium, LLC",
    "innovage-life": "Total Community Options, Inc.",
    "inspira-life": "Inspira Health Network, Inc.",
    "trinity-life": "Trinity Health Corporation",
    "oscar": "Oscar Health, Inc.",
    "kaiser": "Kaiser Foundation Health Plan, Inc.",
    "emblem": "EmblemHealth, Inc.",
}

# Pennsylvania HealthChoices Southeast MCO labels (October 2026 report).
PA_SE_MCO = {
    "amerihealth-caritas": "Keystone",
    "jefferson-health-plans": "Jefferson Health Plans EverWell",
    "unitedhealthcare": "United",
    "geisinger": "Geisinger",
    "upmc": "UPMC",
}
# HealthChoices behavioral health plan for Philadelphia County (CMS 2024 plan name).
PA_BEHAVIORAL_PLAN = {"community-behavioral-health": "Philadelphia County HealthChoices"}
# Community HealthChoices plans serving the five southeast counties (CMS 2024 plan names).
PA_CHC_PLAN = {
    "amerihealth-caritas": "Keystone First",
    "centene": "Pennsylvania Health & Wellness",
    "upmc": "UPMC Community HealthChoices",
}
# NJ FamilyCare plans (CMS 2024 plan names).
NJ_FC_PLAN = {
    "horizon": "Horizon NJ Health",
    "aetna": "Aetna Better Health NJ",
    "elevance": "Amerigroup New Jersey, Inc.",
    "unitedhealthcare": "UnitedHealthcare Community Plan",
    "centene": "Wellcare of New Jersey",
}
# NJ fully integrated dual plans (FIDE SNP rows in the CMS 2024 Medicaid file).
NJ_FIDE_PLAN = {
    "aetna": "Aetna Assure Premier Plus",
    "horizon": "Horizon NJ TotalCare",
    "unitedhealthcare": "UnitedHealthcare Dual Complete NJ-Y001",
    "centene": "Wellcare Dual Liberty",
    "elevance": "Wellpoint Full Dual Advantage",
}
# Commercial carriers named in the Pennsylvania (PID) and New Jersey (DOBI) public market reports.
PA_COMMERCIAL = {
    "independence": ["Keystone Health Plan East", "QCC Insurance Company", "Independence Assurance Company",
                     "Keystone Health Plan East/AmeriHealth HMO Inc."],
    "amerihealth": ["Keystone Health Plan East/AmeriHealth HMO Inc."],
    "highmark": ["Highmark, Inc.", "Highmark Benefits Group", "Highmark Care Benefits (formerly FPLIC)",
                 "Highmark Coverage Advantage", "Highmark Senior Health Company"],
    "capital-blue-cross": ["Capital Advantage Assurance Company", "Keystone Health Plan Central"],
    "geisinger": ["Geisinger Health Plan", "Geisinger Quality Options"],
    "jefferson-health-plans": ["Health Partners Plans, Inc."],
    "oscar": ["Oscar Health Plan of PA"],
    "centene": ["Ambetter Health of Pennsylvania, Inc.", "Ambetter Health Solutions of Pennsylvania, Inc."],
    "unitedhealthcare": ["UnitedHealthcare Insurance Company", "UnitedHealthcare of PA"],
    "upmc": ["UPMC Health Network, Inc. (formerly UPMC Health Options, Inc.)", "UPMC Health Plan, Inc.",
             "UPMC Health Benefits"],
}
NJ_COMMERCIAL = {
    "horizon": ["Horizon Blue Cross Blue Shield of New Jersey", "Horizon Health Services"],
    "amerihealth": ["AmeriHealth HMO and Ins Company", "AmeriHealth HMO", "AmeriHealth Ins Co"],
    "independence": ["AmeriHealth HMO and Ins Company", "AmeriHealth HMO", "AmeriHealth Ins Co"],
    "oscar": ["Oscar Garden State Ins Corporation", "Oscar Garden State Ins Corp."],
    "unitedhealthcare": ["UnitedHealthcare Insurance Company", "Oxford Health Ins Co", "Oxford Health Plans of NJ"],
    "centene": ["Ambetter from WellCare of New Jersey"],
}
# Insurer ids whose names say nothing about which public enrollment count applies.
NO_PUBLIC_ENROLLMENT = {
    "military-va": "TRICARE, VA and other federal programs: no plan enrollment in these public files",
    "specialty-network": "Transplant or cancer specialty network: no member enrollment",
    "behavioral-health": "Behavioral health carve-out or employee assistance program",
    "rental-network": "Rental or wrap network: members belong to many self-funded plans; no public counts",
    "tpa-or-employer": "Third-party administrator, pricing vendor or single employer plan: no public counts",
    "international-patients": "International patient programme: no US enrollment",
    "workers-comp-auto": "Workers' compensation or auto insurance: not health plan enrollment",
    "correctional-or-program": "Correctional health or social programme: no public counts",
    "other": "Self-pay, charity care, hospice or supplemental coverage",
    "blue-plan-out-of-area": ("Out-of-area Blue plan (BlueCard): members belong to another state's Blue plan "
                              "and are not in PA or NJ counts"),
}


def norm(text):
    text = (text or "").casefold().replace("&", " and ")
    return re.sub(r"\s+", " ", text).strip()


def payer_id(payer, plan):
    """The payer name decides first (a plan naming another insurer's network does not change the
    member's insurer); generic Blue names and unknown payers fall back to payer and plan together."""
    text = norm(payer) + " | " + norm(plan)
    for pattern, pid in PAYER_RULES:  # products that override the insurer: workers' comp, transplant networks
        if pid in PLAN_OVERRIDES and re.search(pattern, text):
            return pid
    first = norm(payer) + " |"
    for pattern, pid in PAYER_RULES:
        if pid != "blue-plan-unspecified" and re.search(pattern, first):
            return pid
    for pattern, pid in PAYER_RULES:
        if re.search(pattern, text):
            return pid
    return None


# The ratio file's plan groups (drug_prices.PLAN_GROUPS). Self-pay, charity, unadjusted-charge, Medigap, military,
# VA and other federal program lines are one group, never part of a negotiated median and never a commercial line here.
RATIOS_PLAN_GROUPS = {"other": "commercial_other", "medicare": "medicare", "medicaid": "medicaid",
                      "self_pay": "self_pay_supplemental", "supplement": "self_pay_supplemental",
                      "military": "self_pay_supplemental", "unknown": "unknown"}
SELF_PAY_SUPPLEMENTAL = "self_pay_supplemental"
SELF_PAY_SUPPLEMENTAL_REASONS = {
    "self_pay": "Self-pay, charity care or undiscounted charges: not a plan contract",
    "supplement": "Medicare supplement (Medigap): pays after Original Medicare; no plan enrollment in these public files",
    "military": "TRICARE, VA and other federal programs: no plan enrollment in these public files",
}


# These labels would inherit Medicaid from a brand in drug_prices.py. The filing does
# not identify a product.
PRODUCT_UNSTATED = {
    ("health partners", "all plan types"),
    ("unitedhealthcare community", "unitedhealthcare community"),
}


def line_of_business(pid, payer, plan, ratios_plan_type):
    """'medicare_advantage', 'medicare_ffs', 'medicaid', 'commercial', 'pace', 'self_pay_supplemental' or 'other'.

    The ratio file's self-pay, Medigap and military lines are 'self_pay_supplemental' whatever insurer runs
    them (United Healthcare's VA CCN is not a commercial line). Otherwise words in the payer and plan names
    decide first. A network type or a brand alone cannot establish commercial coverage."""
    if RATIOS_PLAN_GROUPS.get(ratios_plan_type) == SELF_PAY_SUPPLEMENTAL:
        return SELF_PAY_SUPPLEMENTAL
    payer_text, plan_text = norm(payer), norm(plan)
    text = payer_text + " | " + plan_text
    if pid in NO_PUBLIC_ENROLLMENT or (payer_text, plan_text) in PRODUCT_UNSTATED:
        return "other"
    if pid == "medicare-generic":
        return "medicare_ffs" if payer_text == "medicare" and plan_text in ("", "medicare") else "medicare_advantage"
    if pid == "medicaid-generic":
        return "medicaid"
    if pid in PACE_PAYERS:
        return "commercial" if plan_text == "commercial" else "pace"
    if re.search(MEDICARE_WORDS, text):
        return "medicare_advantage"
    if re.search(COMMERCIAL_WORDS, text):
        return "commercial"
    if re.search(MEDICAID_WORDS, text):
        return "medicaid"
    # 'other' in the rate file is a residual group. Aetna PPO and Aetna Medicare
    # PPO, for example, do not carry the same evidence for the coverage line.
    return {"medicare": "medicare_advantage", "medicaid": "medicaid"}.get(ratios_plan_type, "other")


def state_hint(payer, plan):
    text = " " + norm(payer) + " " + norm(plan) + " "
    nj = bool(re.search(r"\bnj\b|new jersey|horizon nj|fidelis", text))
    pa = bool(re.search(r"\bpa\b|pennsylvania|keystone first|\bma\)|americhoice ma|healthchoices|\bchc\b", text))
    return "NJ" if nj and not pa else "PA" if pa and not nj else None


def ratios_type_for(line):
    return {"medicare_advantage": "medicare", "medicare_ffs": "medicare", "pace": "medicare",
            "medicaid": "medicaid"}.get(line, "other")


def ratios_group_for(line):
    """The ratio file's plan group that a line of business belongs to."""
    if line == SELF_PAY_SUPPLEMENTAL:
        return SELF_PAY_SUPPLEMENTAL
    return RATIOS_PLAN_GROUPS[ratios_type_for(line)]
