"""Dates stated inside the 36 manufacturer 340B notices listed in 340B ESP (D192).

usage: python3 -B extract_notice_dates.py NOTICES_DIR     (needs pypdf; NOTICES_DIR holds <source_record_id>.pdf as served by 340besp.com)
For each PDF it reads the first three pages and keeps every date that sits in a sentence with 'effective', 'beginning', 'starting' or 'as of',
as an ISO date. It writes notice-dates.json: {source_record_id: {pdf_sha256, pages_read, text_found, effective_dates: [...]}}.
The notice's text is not stored. A person must still choose which date is THE effective date where a notice lists several.
"""
import hashlib, json, re, sys
from pathlib import Path
import pypdf

MONTHS = {m: i + 1 for i, m in enumerate('january february march april may june july august september october november december'.split())}
LONG = re.compile(r'(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})')
SHORT = re.compile(r'\b(\d{1,2})/(\d{1,2})/(\d{4}|\d{2})\b')
TRIG = re.compile(r'(?i)(effective|beginning|starting|as of)')


def iso(y, m, d):
    return f'{int(y):04d}-{int(m):02d}-{int(d):02d}'


def dates_in(sentence):
    out = []
    for m in LONG.finditer(sentence):
        out.append(iso(m.group(3), MONTHS[m.group(1).lower()], m.group(2)))
    for m in SHORT.finditer(sentence):
        y = int(m.group(3)); y = y + 2000 if y < 100 else y
        out.append(iso(y, m.group(1), m.group(2)))
    return out


def main(folder):
    res = {}
    for pdf in sorted(Path(folder).glob('*.pdf')):
        data = pdf.read_bytes()
        r = pypdf.PdfReader(pdf)
        pages = r.pages[:3]
        text = ' '.join(' '.join((p.extract_text() or '') for p in pages).split())
        found = []
        for s in re.split(r'(?<=[.;:•])\s+', text):
            if TRIG.search(s):
                for d in dates_in(s):
                    if d not in found:
                        found.append(d)
        res[pdf.stem] = {'pdf_sha256': hashlib.sha256(data).hexdigest(), 'pages_read': len(pages), 'text_found': bool(text), 'effective_dates': sorted(found)}
    Path(__file__).with_name('notice-dates.json').write_text(json.dumps(res, indent=1, sort_keys=True) + '\n')
    print(len(res), 'notices;', sum(1 for v in res.values() if v['effective_dates']), 'with a stated date;', [k for k, v in res.items() if not v['effective_dates']])


if __name__ == '__main__':
    main(sys.argv[1])
