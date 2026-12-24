"""One name list for research funders, one display name per journal, and the MeSH keyword match rule.

Funder names reach us in three styles: Europe PMC / PubMed use NLM grant-agency strings
("NCI NIH HHS"), Crossref uses Funder Registry names ("National Cancer Institute"), and a few
come as free text. `canonical_funder` returns (id, name, parent) where id is a stable slug.
"""
import html
import re
import unicodedata

NIH = 'National Institutes of Health'
# NLM grant-agency strings for NIH institutes and centres: "<code> NIH HHS".
NIH_INSTITUTES = {
    'NCI': 'National Cancer Institute', 'NEI': 'National Eye Institute',
    'NHLBI': 'National Heart, Lung, and Blood Institute', 'NHGRI': 'National Human Genome Research Institute',
    'NIA': 'National Institute on Aging', 'NIAAA': 'National Institute on Alcohol Abuse and Alcoholism',
    'NIAID': 'National Institute of Allergy and Infectious Diseases',
    'NIAMS': 'National Institute of Arthritis and Musculoskeletal and Skin Diseases',
    'NIBIB': 'National Institute of Biomedical Imaging and Bioengineering',
    'NICHD': 'Eunice Kennedy Shriver National Institute of Child Health and Human Development',
    'NIDCD': 'National Institute on Deafness and Other Communication Disorders',
    'NIDCR': 'National Institute of Dental and Craniofacial Research',
    'NIDDK': 'National Institute of Diabetes and Digestive and Kidney Diseases',
    'NIDA': 'National Institute on Drug Abuse', 'NIEHS': 'National Institute of Environmental Health Sciences',
    'NIGMS': 'National Institute of General Medical Sciences', 'NIMH': 'National Institute of Mental Health',
    'NIMHD': 'National Institute on Minority Health and Health Disparities',
    'NINDS': 'National Institute of Neurological Disorders and Stroke',
    'NINR': 'National Institute of Nursing Research', 'NLM': 'National Library of Medicine',
    'NCCIH': 'National Center for Complementary and Integrative Health',
    'NCATS': 'National Center for Advancing Translational Sciences', 'FIC': 'Fogarty International Center',
    'NCRR': 'National Center for Research Resources', 'NCCAM': 'National Center for Complementary and Alternative Medicine',
    'OD': 'NIH Office of the Director', 'CC': 'NIH Clinical Center', 'CSR': 'Center for Scientific Review',
}
OTHER_HHS = {
    'AHRQ HHS': 'Agency for Healthcare Research and Quality', 'CDC HHS': 'Centers for Disease Control and Prevention',
    'FDA HHS': 'U.S. Food and Drug Administration', 'HRSA HHS': 'Health Resources and Services Administration',
    'ACF HHS': 'Administration for Children and Families', 'ACL HHS': 'Administration for Community Living',
    'ASPE HHS': 'Office of the Assistant Secretary for Planning and Evaluation',
    'ASPR HHS': 'Administration for Strategic Preparedness and Response',
    'SAMHSA HHS': 'Substance Abuse and Mental Health Services Administration',
    'CMS HHS': 'Centers for Medicare & Medicaid Services', 'PHS HHS': 'U.S. Public Health Service',
    'HHS': 'U.S. Department of Health and Human Services', 'NIOSH CDC HHS': 'National Institute for Occupational Safety and Health',
    'ODCDC CDC HHS': 'Centers for Disease Control and Prevention', 'NCEH CDC HHS': 'Centers for Disease Control and Prevention',
    'NCIPC CDC HHS': 'Centers for Disease Control and Prevention', 'NCCDPHP CDC HHS': 'Centers for Disease Control and Prevention',
    'NCHHSTP CDC HHS': 'Centers for Disease Control and Prevention', 'NCBDDD CDC HHS': 'Centers for Disease Control and Prevention',
    'NCEZID CDC HHS': 'Centers for Disease Control and Prevention', 'NCIRD CDC HHS': 'Centers for Disease Control and Prevention',
    'OPHPR CDC HHS': 'Centers for Disease Control and Prevention', 'OSELS CDC HHS': 'Centers for Disease Control and Prevention',
    'OMH HHS': 'Office of Minority Health', 'ORI HHS': 'Office of Research Integrity',
    'OASH HHS': 'Office of the Assistant Secretary for Health', 'OWH HHS': 'Office on Women\'s Health',
    'NIH HHS': NIH, 'Intramural NIH HHS': NIH, 'NIH Office of the Director': 'NIH Office of the Director',
}
ALIASES = {
    'nih': NIH, 'national institutes of health': NIH, 'national institutes of health (nih)': NIH,
    'us department of health and human services': 'U.S. Department of Health and Human Services',
    'department of health and human services': 'U.S. Department of Health and Human Services',
    'u.s. department of health and human services': 'U.S. Department of Health and Human Services',
    'department of veterans affairs': 'U.S. Department of Veterans Affairs',
    'veterans affairs': 'U.S. Department of Veterans Affairs', 'us department of veterans affairs': 'U.S. Department of Veterans Affairs',
    'u.s. department of veterans affairs': 'U.S. Department of Veterans Affairs',
    'va': 'U.S. Department of Veterans Affairs', 'office of research and development': 'U.S. Department of Veterans Affairs',
    'cslrd va': 'U.S. Department of Veterans Affairs', 'blrd va': 'U.S. Department of Veterans Affairs',
    'hsrd va': 'U.S. Department of Veterans Affairs', 'rrd va': 'U.S. Department of Veterans Affairs',
    'cser va': 'U.S. Department of Veterans Affairs', 'csrd va': 'U.S. Department of Veterans Affairs',
    'nsf': 'National Science Foundation', 'national science foundation': 'National Science Foundation',
    'national science foundation (nsf)': 'National Science Foundation',
    'howard hughes medical institute': 'Howard Hughes Medical Institute', 'hhmi': 'Howard Hughes Medical Institute',
    'wellcome trust': 'Wellcome Trust', 'wellcome': 'Wellcome Trust', 'medical research council': 'Medical Research Council',
    'mrc': 'Medical Research Council', 'cancer research uk': 'Cancer Research UK',
    'canadian institutes of health research': 'Canadian Institutes of Health Research', 'cihr': 'Canadian Institutes of Health Research',
    'department of defense': 'U.S. Department of Defense', 'u.s. department of defense': 'U.S. Department of Defense',
    'us department of defense': 'U.S. Department of Defense', 'dod': 'U.S. Department of Defense',
    'patient-centered outcomes research institute': 'Patient-Centered Outcomes Research Institute', 'pcori': 'Patient-Centered Outcomes Research Institute',
    'american heart association': 'American Heart Association', 'american cancer society': 'American Cancer Society',
    'european research council': 'European Research Council', 'erc': 'European Research Council',
    'national natural science foundation of china': 'National Natural Science Foundation of China',
    'nnsfc': 'National Natural Science Foundation of China', 'bill and melinda gates foundation': 'Bill & Melinda Gates Foundation',
    'bill & melinda gates foundation': 'Bill & Melinda Gates Foundation', 'gates foundation': 'Bill & Melinda Gates Foundation',
    'robert wood johnson foundation': 'Robert Wood Johnson Foundation', 'rwjf': 'Robert Wood Johnson Foundation',
    'centers for disease control and prevention': 'Centers for Disease Control and Prevention', 'cdc': 'Centers for Disease Control and Prevention',
    'us centers for disease control and prevention': 'Centers for Disease Control and Prevention',
    'u.s. centers for disease control and prevention': 'Centers for Disease Control and Prevention',
    'food and drug administration': 'U.S. Food and Drug Administration', 'fda': 'U.S. Food and Drug Administration',
    'u.s. food and drug administration': 'U.S. Food and Drug Administration',
    'us food and drug administration': 'U.S. Food and Drug Administration',
    'agency for healthcare research and quality': 'Agency for Healthcare Research and Quality', 'ahrq': 'Agency for Healthcare Research and Quality',
    'health resources and services administration': 'Health Resources and Services Administration', 'hrsa': 'Health Resources and Services Administration',
}
for _code, _name in NIH_INSTITUTES.items():
    ALIASES[_name.lower()] = _name
    ALIASES[_code.lower()] = _name
ALIASES.update({
    'national institute of child health and human development': NIH_INSTITUTES['NICHD'],
    'national institute of health': NIH, 'nih office of the director': 'NIH Office of the Director',
    'national institutes of health nih': NIH, 'national institute for health research': 'National Institute for Health and Care Research',
    'national institute for health and care research': 'National Institute for Health and Care Research',
    'nihr': 'National Institute for Health and Care Research',
    'national institute of environmental health sciences nih': NIH_INSTITUTES['NIEHS'],
})
NSF, DOE = 'National Science Foundation', 'U.S. Department of Energy'
ALIASES.update({name.lower(): NSF for name in (
    # Crossref files the foundation's divisions as funders of their own.
    'U.S. National Science Foundation', 'US National Science Foundation', 'National Science Foundation Graduate Research Fellowship Program',
    'Division of Chemistry', 'Division of Materials Research', 'Division of Physics', 'Division of Astronomical Sciences',
    'Division of Chemical, Bioengineering, Environmental, and Transport Systems', 'Division of Graduate Education',
    'Division of Civil, Mechanical and Manufacturing Innovation', 'Division of Environmental Biology', 'Division of Mathematical Sciences',
    'Division of Molecular and Cellular Biosciences', 'Division of Integrative Organismal Systems', 'Division of Biological Infrastructure',
    'Division of Behavioral and Cognitive Sciences', 'Division of Information and Intelligent Systems', 'Division of Computing and Communication Foundations',
    'Division of Computer and Network Systems', 'Division of Electrical, Communications and Cyber Systems', 'Division of Earth Sciences',
    'Division of Ocean Sciences', 'Division of Atmospheric and Geospace Sciences', 'Division of Engineering Education and Centers',
    'Directorate for Biological Sciences', 'Directorate for Mathematical and Physical Sciences', 'Office of Advanced Cyberinfrastructure')})
ALIASES.update({name.lower(): DOE for name in (
    'Basic Energy Sciences', 'Office of Science', 'Biological and Environmental Research', 'High Energy Physics', 'Fusion Energy Sciences',
    'Advanced Scientific Computing Research', 'Nuclear Physics', 'U.S. Department of Energy', 'US Department of Energy', 'Department of Energy')})
ALIASES.update({key.lower(): name for name, keys in {
    'American Heart Association': ('American Heart Association Inc', 'American Heart Association-American Stroke Association'),
    'Johnson & Johnson': ('Johnson and Johnson',), 'Bristol Myers Squibb': ('Bristol-Myers Squibb', 'Bristol-Myers Squibb Company', 'Bristol Myers Squibb'),
    'Novartis': ('Novartis Pharmaceuticals Corporation', 'Novartis Pharmaceuticals'), 'GSK': ('GlaxoSmithKline', 'GSK'),
    'Swiss National Science Foundation': ('Schweizerischer Nationalfonds zur Förderung der Wissenschaftlichen Forschung',),
    'German Research Foundation': ('Deutsche Forschungsgemeinschaft',), 'Austrian Science Fund': ('Austrian Science Fund FWF',),
    'Swedish Research Council': ('Vetenskapsrådet',), 'Dutch Research Council': ('Nederlandse Organisatie voor Wetenschappelijk Onderzoek',),
    'European Research Council': ('H2020 European Research Council', 'HORIZON EUROPE European Research Council'),
    'National Aeronautics and Space Administration': ('NASA',), 'Centers for Disease Control and Prevention': ('Intramural CDC HHS',),
    "Children's Hospital of Philadelphia": ("The Children's Hospital of Philadelphia",),
    'Perelman School of Medicine, University of Pennsylvania': ('University of Pennsylvania Perelman School of Medicine', 'Perelman School of Medicine'),
    'U.S. Department of Veterans Affairs': ('Health Services Research and Development',),
    NIH: ('US National Institutes of Health', 'U.S. National Institutes of Health', 'WHI NIH HHS', 'NIH Clinical Center', 'Clinical Center'),
    'NIH Office of the Director': ('National Institutes of Health Office of the Director',),
    NIH_INSTITUTES['NLM']: ('U.S. National Library of Medicine',), NIH_INSTITUTES['NIA']: ('National Institute of Aging',),
}.items() for key in keys})
# Text publishers file in the funder field that names nobody.
NOBODY = re.compile(r'^(none|n/?a|nil|no|not applicable|unfunded|self[- ]funded|open access funding.*|(the )?authors? (have )?(received|declare|report).*'
                    r'|(this (work|study|research) )?(received|was conducted with|had) no .*|no (specific |external )?(funding|grant|financial).*)\.?$', re.I)
# Words that may surround an institute's name without making it a different funder.
AROUND = set('division divisions of the and intramural extramural research program branch nih us u.s. national institutes health cancer prevention '
             'epidemiology genetics microbiology infectious diseases center for a part'.split())
_ALNUM = {}


NIH_PARENT = {name: NIH for name in NIH_INSTITUTES.values() if not name.startswith('NIH ')}
NIH_PARENT['NIH Office of the Director'] = NIH


def alnum(value):
    return re.sub(r'[^a-z0-9]+', '', fold(value).replace('&', 'and'))


def fold(value):
    value = unicodedata.normalize('NFKD', value or '')
    value = ''.join(c for c in value if not unicodedata.combining(c))
    return re.sub(r'\s+', ' ', re.sub(r'[^\w&.() -]', ' ', value.replace('\u2019', "'").replace("'", ''))).strip().lower()


def slug(name):
    return re.sub(r'[^a-z0-9]+', '-', fold(name)).strip('-')


def _fill():
    for key, value in ALIASES.items():
        _ALNUM[alnum(key)] = value
    for value in set(NIH_INSTITUTES.values()) | set(OTHER_HHS.values()) | {NIH}:
        _ALNUM.setdefault(alnum(value), value)


def _institute_in(text):
    """The one NIH institute a longer name is about ('NIH National Cancer Institute'), never one that only shares words
    ('National Institute of Mental Health and Neurosciences' is in India)."""
    code = re.fullmatch(r'NIH[ /]+([A-Z]+)|([A-Z]+)[ /]+NIH|([A-Z]+) Division of Intramural Research', text)
    if code:
        return NIH_INSTITUTES.get(next(filter(None, code.groups())))
    words = ' ' + fold(text).replace(',', '') + ' '
    found = []
    for name in NIH_INSTITUTES.values():
        needle = ' ' + fold(name).replace(',', '') + ' '
        if needle in words and set(words.replace(needle, ' ').split()) <= AROUND:
            found.append(name)
    return found[0] if len(found) == 1 else None


def canonical_funder(raw):
    """Return (slug, display name, parent name or None) for a raw agency / funder name, None when it names nobody."""
    text = re.sub(r'\s+', ' ', (raw or '').strip())
    if not text:
        return None
    match = re.fullmatch(r'([A-Z]+) NIH HHS', text)
    if match and match.group(1) in NIH_INSTITUTES:
        name = NIH_INSTITUTES[match.group(1)]
    elif text in OTHER_HHS:
        name = OTHER_HHS[text]
    else:
        text = html.unescape(html.unescape(text)).split('|')[-1].strip() or text
        if NOBODY.match(text):
            return None
        bare = re.sub(r'\s*\([^)]*\)\s*$', '', text)
        name = _ALNUM.get(alnum(text)) or _ALNUM.get(alnum(bare)) or _institute_in(text) or bare or text
    return slug(name), name, NIH_PARENT.get(name)


_fill()


def keyword_key(value):
    """Capitals, apostrophes (straight and curly), hyphens and a trailing plural s do not make two terms differ."""
    value = fold(value).replace('-', ' ')
    value = re.sub(r'\s+', ' ', value)
    return re.sub(r'(?<=[a-rt-z])s$', '', value) if len(value) > 4 and not value.endswith(('us', 'is', 'ss')) else value
