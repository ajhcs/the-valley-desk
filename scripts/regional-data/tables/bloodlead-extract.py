"""Extract county / municipality blood lead tables from the saved PA and NJ annual-report PDFs.
Needs pdfplumber (not standard library).  usage: bloodlead-extract.py RAW_DIR OUT_JSON
RAW_DIR holds pa2016.pdf..pa2023.pdf and nj2018.pdf..nj2025.pdf (URLs in pa-bloodlead-surveillance.py / nj-bloodlead-surveillance.py).
OUT_JSON (extracted.json) is the input of the two builders."""
import sys, os, re, json
import pdfplumber

RAW, OUT = sys.argv[1], sys.argv[2]

def text_lines(path):
    lines = []
    with pdfplumber.open(path) as pdf:
        for p in pdf.pages:
            lines += (p.extract_text() or '').split('\n')
    return lines

def num(t):
    t = t.replace(',', '').rstrip('%')
    return float(t) if '.' in t else int(t)

NUMROW = re.compile(r'^((?:[\d,]+(?:\.\d+)?%?)(?:\s+[\d,]+(?:\.\d+)?%?)*)$')
out = []

# ---------- Pennsylvania: county tables (confirmation status) ----------
PA_COUNTIES = ['Adams','Allegheny','Armstrong','Beaver','Bedford','Berks','Blair','Bradford','Bucks','Butler','Cambria','Cameron','Carbon','Centre','Chester','Clarion','Clearfield','Clinton','Columbia','Crawford','Cumberland','Dauphin','Delaware','Elk','Erie','Fayette','Forest','Franklin','Fulton','Greene','Huntingdon','Indiana','Jefferson','Juniata','Lackawanna','Lancaster','Lawrence','Lebanon','Lehigh','Luzerne','Lycoming','McKean','Mercer','Mifflin','Monroe','Montgomery','Montour','Northampton','Northumberland','Perry','Philadelphia','Pike','Potter','Schuylkill','Snyder','Somerset','Sullivan','Susquehanna','Tioga','Union','Venango','Warren','Washington','Wayne','Westmoreland','Wyoming','York']
# heading regex per year: (age, regex) ; first match after the table of contents (line > 80)
def pa_sections(lines, year):
    heads = []
    for i, l in enumerate(lines):
        if i < 80: continue
        m = re.match(r'^Table (\d+)[.:] Number of Children Aged 0.(23|71) Months,? by County of Residence and Elevated Blood Lead Confirmation', l)
        if m: heads.append((i, '0-%s months' % m.group(2), int(m.group(1))))
    return heads
for fn, year in [('pa2016.pdf',2016),('pa2017.pdf',2017),('pa2018.pdf',2018),('pa2019.pdf',2019),('pa2020.pdf',2020),('pa2021.pdf',2021),('pa2022.pdf',2022),('pa2023.pdf',2023)]:
    lines = text_lines(os.path.join(RAW, fn))
    heads = pa_sections(lines, year)
    seen = set()
    for i, age, tn in heads:
        if age in seen: continue
        seen.add(age)
        # the first table of this age only: stop at next line starting 'Table '
        j = i + 1
        while j < len(lines) and not re.match(r'^Table \d+[.:]', lines[j]): j += 1
        for l in lines[i+1:j]:
            name = next((c for c in PA_COUNTIES + ['Total'] if l.startswith(c + ' ')), None)
            if not name: continue
            rest = l[len(name):].strip()
            if not NUMROW.match(rest): continue
            out.append({'src': fn, 'state': 'PA', 'year': year, 'geo': 'county' if name != 'Total' else 'state', 'name': name, 'age': age, 'table': tn, 'nums': [num(t) for t in rest.split()]})
    # Upper Darby township from the major-municipality tables 9 (0-23) and 10 (0-71)
    for i, l in enumerate(lines):
        m = re.match(r'^Table (9|10)[:.] Number of Children Aged 0.(23|71) Months by Major Municipality', l)
        if not m or i < 80: continue
        age = '0-%s months' % m.group(2)
        j = i + 1
        while j < len(lines) and not re.match(r'^Table \d+[.:]', lines[j]): j += 1
        blk = lines[i+1:j]
        for k, b in enumerate(blk):
            if b.startswith('Upper Darby'):
                cand = [b] + blk[k+1:k+3]
                for c in cand:
                    toks = c.split()
                    t = []
                    for x in toks:
                        if NUMROW.match(x): t.append(x)
                    if len(t) >= 8:
                        out.append({'src': fn, 'state': 'PA', 'year': year, 'geo': 'municipality', 'name': 'Upper Darby township', 'age': age, 'table': int(m.group(1)), 'nums': [num(x) for x in t]})
                        break
                break

# ---------- New Jersey SFY2018-SFY2025 ----------
REGION_MUNIS = [
 ('CAMDEN', r'CAMDEN'), ('CHERRY HILL', r'CHERRY HILL'), ('EVESHAM', r'EVESHAM'), ('EWING', r'EWING'),
 ('GLOUCESTER', r'GLOUCESTER'), ('HAMILTON (Mercer County)', r'HAMILTON(?: \(Mercer(?: County\))?)?'),
 ('MONROE (Gloucester County)', r'MONROE \(Gloucester(?: County\))?'), ('MOUNT LAUREL', r'MOUNT LAUREL'),
 ('PENNSAUKEN', r'PENNSAUKEN'), ('TRENTON', r'TRENTON'), ('WASHINGTON (Gloucester County)', r'WASHINGTON(?: \(Gloucester(?: County\))?)?'), ('WINSLOW', r'WINSLOW')]
SKIP = re.compile(r'^(Total|Children|BLL|EBLL|Municipality|County|<|\*|Percent|Caution|=====|\d+$|Table|SFY)')
def nj_rows(block):
    rows = []; prev = None
    for l in block:
        l = l.strip()
        m = re.match(r'^([A-Za-z][A-Za-z .\'()-]*?)\s+((?:[\d,]+(?:\.\d+)?%?)(?:\s+[\d,]+(?:\.\d+)?%?)+)$', l)
        if m and not SKIP.match(l):
            rows.append([m.group(1).strip(), [num(t) for t in m.group(2).split()]])
            prev = None
        elif NUMROW.match(l) and prev:
            rows.append([prev, [num(t) for t in l.split()]]); prev = None
        elif re.match(r'^[A-Z][A-Z .\'()-]*$', l) and not SKIP.match(l):
            if rows and rows[-1][0].endswith('(') is False and re.match(r'^(County\)|TOWNSHIP|CITY)$', l): rows[-1][0] += ' ' + l
            else: prev = l
        elif re.match(r'^(County\)|\(.*County\))\s*$', l) and rows:
            rows[-1][0] += ' ' + l
        elif re.match(r'^[A-Z][A-Za-z .\'-]*\(?[A-Za-z]* *$', l) and not SKIP.match(l):
            prev = l
    return rows
for y in range(2018, 2026):
    fn = f'nj{y}.pdf'
    lines = text_lines(os.path.join(RAW, fn))
    for i, l in enumerate(lines):
        m = re.match(r'^SFY %d: Number of Children (.*)$' % y, l)
        if not m: continue
        head = ' '.join(lines[i:i+3])
        if 'Environmental' in head or 'Population' in head: continue
        if re.search(r'Six \(6\) to 26|Six Months Through 26|six \(6\) to 26', head, re.I): age = '6-26 months'
        elif re.search(r'<6 years|Younger Than Six', head, re.I): age = 'under 6 years'
        elif re.search(r'by BLL and County of Residence', head) or re.search(r'Number of Children by BLL', head): age = 'under 17 years'
        else: continue
        geo = 'municipality' if 'Large' in head else 'county'
        j = i + 1
        while j < len(lines) and not re.match(r'^(Total Children =|Total Screened =|Total EBLL|Table \d|TABLE \d|SFY \d{4}: Number)', lines[j]) : j += 1
        # include the Total row that sits just before the footnotes
        if geo == 'county':
            for name, nums in nj_rows(lines[i+1:j+1]):
                out.append({'src': fn, 'state': 'NJ', 'year': y, 'geo': geo, 'name': name, 'age': age, 'table': 0, 'nums': nums})
        else:
            flat = ' '.join(x.strip() for x in lines[i+1:j+1])
            NUMS = r'((?:[\d,]+(?:\.\d+)?%? ){9,11}[\d,]+(?:\.\d+)?%?)(?= |$)'
            for label, pat in REGION_MUNIS:
                mm = re.search(r'(?<![A-Z(])' + pat + r'\s+' + NUMS, flat)
                if not mm and label.startswith('MONROE'):
                    mm = re.search(r'(?<![A-Z(])MONROE\s+' + NUMS + r'\s+\(Gloucester', flat)
                if mm: out.append({'src': fn, 'state': 'NJ', 'year': y, 'geo': geo, 'name': label, 'age': age, 'table': 0, 'nums': [num(t) for t in mm.group(1).split()][:12 if y >= 2025 else 11]})
        for l2 in lines[i+1:j+2]:
            mu = re.match(r'^(?:Unknown|NA)\s*[Aa]?d?d?r?e?s?s?\s*(?:N/?A\s+N/?A\s+)?((?:[\d,]+(?:\.\d+)?%?\s?)+)$', l2.strip()) if re.match(r'^(Unknown|NA)', l2.strip()) else None
            if mu and geo == 'county':
                nn = [num(t) for t in mu.group(1).split()]
                out.append({'src': fn, 'state': 'NJ', 'year': y, 'geo': 'unknown-address', 'name': 'Unknown address', 'age': age, 'table': 0, 'nums': nn})
        # total row
        for l2 in lines[i+1:j+2]:
            mm = re.match(r'^Total\s+((?:[\d,]+(?:\.\d+)?%?)(?:\s+[\d,]+(?:\.\d+)?%?)+)$', l2.strip())
            if mm: out.append({'src': fn, 'state': 'NJ', 'year': y, 'geo': 'state' if geo=='county' else 'municipality-total', 'name': 'Total', 'age': age, 'table': 0, 'nums': [num(t) for t in mm.group(1).split()]})
json.dump(out, open(OUT, 'w'), indent=0)
print(len(out))
