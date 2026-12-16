#!/usr/bin/env python3
"""Current name, type, status and CMS overall rating for every hospital in the nine counties.

Reads two pinned CMS files, checks their sha256 against sources.json, and writes
out/hospital-status.json keyed by CMS Certification Number (CCN):

- Provider of Services, hospitals and other facilities, Q3 2026: category 01 (hospital) rows whose
  FIPS county is one of the nine, plus the county decisions below. Gives type, open or closed, dates.
- Hospital General Information, November 12, 2026 release: current Care Compare name, hospital type,
  ownership, emergency services and the overall star rating, for every hospital CMS lists, VA included.

    python3 -I build_status.py [--raw RAW]           # write out/
    python3 -I build_status.py [--raw RAW] --check   # compare with out/

No phone numbers or street addresses are written. Output is deterministic: sorted keys, no timestamps.
"""
import argparse
import csv
import hashlib
import io
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_RAW = '/workspace/build/builderbob/tvd-code-meanings-20261215/raw'
OUT = os.path.join(HERE, 'out')
OUT_FILE = 'hospital-status.json'

COUNTIES = {
    '42017': 'Bucks', '42029': 'Chester', '42045': 'Delaware', '42091': 'Montgomery', '42101': 'Philadelphia',
    '34005': 'Burlington', '34007': 'Camden', '34015': 'Gloucester', '34021': 'Mercer',
}
BY_NAME = {(('PA' if f.startswith('42') else 'NJ'), n.upper()): f for f, n in COUNTIES.items()}
# Reviewed county decisions where CMS files place a hospital outside the region (roster, Census-checked).
COUNTY_DECISIONS = {
    '314005': ('34007', 'Ancora Psychiatric Hospital: CMS files give Atlantic County; the site is in Winslow Township, Camden County.'),
}
SUBTYPES = {
    '01': 'acute', '02': 'long_term', '04': 'psychiatric', '05': 'rehabilitation', '06': 'childrens',
    '07': 'psychiatric', '11': 'critical_access', '20': 'transplant',
}
HGI_TYPES = {
    'Acute Care Hospitals': 'acute', 'Critical Access Hospitals': 'critical_access', 'Childrens': 'childrens',
    'Psychiatric': 'psychiatric', 'Acute Care - Veterans Administration': 'veterans',
    'Acute Care - Department of Defense': 'defense', 'Dedicated Cancer Care': 'cancer',
}
TYPE_LABELS = {
    'acute': 'Acute care', 'critical_access': 'Critical access', 'childrens': "Children's", 'psychiatric': 'Psychiatric',
    'rehabilitation': 'Rehabilitation', 'long_term': 'Long-term care', 'cancer': 'Cancer', 'veterans': 'Veterans Affairs',
    'defense': 'Military', 'federal': 'Federal', 'state_institution': 'State institution', 'transplant': 'Transplant program',
    'other': 'Other',
}
TERMINATION = {
    '00': None, '01': 'voluntary: merger or closure', '02': 'voluntary: dissatisfied with reimbursement',
    '03': 'voluntary: risk of involuntary termination', '04': 'voluntary: other', '05': 'involuntary: failed requirements',
    '06': 'involuntary: agreement not met', '07': 'other: change of ownership', '08': 'other: provider status change',
}


def iso(day):
    day = (day or '').strip()
    return f'{day[:4]}-{day[4:6]}-{day[6:8]}' if len(day) == 8 and day.isdigit() else None


def number(text):
    text = (text or '').strip()
    return int(text) if text.isdigit() else None


def read_verified(raw, source):
    path = os.path.join(raw, source['path'])
    with open(path, 'rb') as fh:
        data = fh.read()
    digest = hashlib.sha256(data).hexdigest()
    if digest != source['sha256']:
        raise SystemExit(f"{source['id']}: sha256 {digest} does not match the pin {source['sha256']}")
    return data


def rows(data, encoding):
    return list(csv.DictReader(io.StringIO(data.decode(encoding))))


def pos_type(row):
    ccn, sub = row['PRVDR_NUM'], row['PRVDR_CTGRY_SBTYP_CD'].strip()
    if sub in SUBTYPES:
        return SUBTYPES[sub]
    if ccn.endswith('F'):
        return 'federal'
    if ccn.endswith('E'):
        return 'state_institution'
    return 'other'


def quality(row):
    stars = row['Hospital overall rating'].strip()
    return {
        'stars': int(stars) if stars.isdigit() else None,
        'rating_status': 'rated' if stars.isdigit() else (stars or 'blank').lower().replace(' ', '_'),
        'rating_footnote': row['Hospital overall rating footnote'].strip() or None,
        'hospital_type': row['Hospital Type'].strip(),
        'ownership': row['Hospital Ownership'].strip() or None,
        'emergency_services': {'Yes': True, 'No': False}.get(row['Emergency Services'].strip()),
        'birthing_friendly': {'Y': True}.get(row['Meets criteria for birthing friendly designation'].strip(), False),
        'groups': {
            group: {'measures': number(row[f'Count of Facility {label} Measures'])}
            | ({'better': number(row[f'Count of {label} Measures Better']),
                'no_different': number(row[f'Count of {label} Measures No Different']),
                'worse': number(row[f'Count of {label} Measures Worse'])} if group != 'patient_experience' and group != 'timely_effective' else {})
            for group, label in (('mortality', 'MORT'), ('safety', 'Safety'), ('readmission', 'READM'),
                                 ('patient_experience', 'Pt Exp'), ('timely_effective', 'TE'))
        },
    }


def build(raw):
    with open(os.path.join(HERE, 'sources.json'), encoding='utf-8') as fh:
        sources = {s['id']: s for s in json.load(fh)}
    pos = rows(read_verified(raw, sources['cms-pos-hospitals-2026q3']), 'latin-1')
    hgi = rows(read_verified(raw, sources['cms-hospital-general-information-2026-11']), 'utf-8-sig')

    general = {}
    for r in hgi:
        fips = BY_NAME.get((r['State'].strip(), r['County/Parish'].strip().upper()))
        ccn = r['Facility ID'].strip()
        if fips or ccn in COUNTY_DECISIONS:
            general[ccn] = (fips, r)

    out = {}
    for r in pos:
        ccn = r['PRVDR_NUM'].strip()
        fips = r['FIPS_STATE_CD'] + r['FIPS_CNTY_CD']
        if r['PRVDR_CTGRY_CD'] != '01' or (fips not in COUNTIES and ccn not in COUNTY_DECISIONS):
            continue
        decision = COUNTY_DECISIONS.get(ccn)
        g = general.get(ccn, (None, None))[1]
        kind = pos_type(r)
        if g and HGI_TYPES.get(g['Hospital Type'].strip()) in ('veterans', 'defense', 'cancer', 'childrens'):
            kind = HGI_TYPES[g['Hospital Type'].strip()]
        open_ = r['PGM_TRMNTN_CD'] == '00'
        out[ccn] = {
            'ccn': ccn,
            'name': (g['Facility Name'].strip() if g else r['FAC_NAME'].strip()),
            'name_source': 'care_compare' if g else 'provider_of_services',
            'pos_name': r['FAC_NAME'].strip(),
            'city': r['CITY_NAME'].strip().title(),
            'zip': r['ZIP_CD'][:5],
            'county_fips': decision[0] if decision else fips,
            'county_note': decision[1] if decision else None,
            'type': kind,
            'type_label': TYPE_LABELS[kind],
            'status': 'open' if open_ else 'closed',
            'terminated_on': None if open_ else iso(r['TRMNTN_EXPRTN_DT']),
            'termination_reason': TERMINATION.get(r['PGM_TRMNTN_CD'], 'other') if not open_ else None,
            'certified_on': iso(r['CRTFCTN_DT']),
            'participating_since': iso(r['ORGNL_PRTCPTN_DT']),
            'beds': number(r['BED_CNT']),
            'cross_reference_ccn': r['CROSS_REF_PROVIDER_NUMBER'].strip() or None,
            'quality': quality(g) if g else None,
        }
    # Care Compare lists a few hospitals that POS places elsewhere or lacks; keep them with their Care Compare facts.
    for ccn, (fips, g) in sorted(general.items()):
        if ccn in out:
            continue
        kind = HGI_TYPES.get(g['Hospital Type'].strip(), 'other')
        decision = COUNTY_DECISIONS.get(ccn)
        out[ccn] = {
            'ccn': ccn, 'name': g['Facility Name'].strip(), 'name_source': 'care_compare', 'pos_name': None,
            'city': g['City/Town'].strip().title(), 'zip': g['ZIP Code'].strip()[:5],
            'county_fips': decision[0] if decision else fips, 'county_note': decision[1] if decision else None,
            'type': kind, 'type_label': TYPE_LABELS[kind], 'status': 'listed', 'terminated_on': None,
            'termination_reason': None, 'certified_on': None, 'participating_since': None, 'beds': None,
            'cross_reference_ccn': None, 'quality': quality(g),
        }

    hospitals = [out[c] for c in sorted(out)]
    counts = {}
    for h in hospitals:
        key = f"{h['status']}:{h['type']}"
        counts[key] = counts.get(key, 0) + 1
    return {
        'about': ('Current CMS name, hospital type, Medicare status and Care Compare overall rating for every '
                  'hospital CCN in the nine counties. Status "closed" means the Medicare agreement is terminated in '
                  'Provider of Services; "listed" means Care Compare lists it but POS does not place it here.'),
        'release': {'provider_of_services': '2026-Q3', 'hospital_general_information': '2026-11-12'},
        'sources': sorted(sources),
        'type_labels': TYPE_LABELS,
        'counts': dict(sorted(counts.items())),
        'hospitals': hospitals,
    }


def dumps(value):
    return json.dumps(value, indent=1, sort_keys=True, ensure_ascii=False) + '\n'


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--raw', default=DEFAULT_RAW)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args(argv)
    text = dumps(build(args.raw))
    path = os.path.join(OUT, OUT_FILE)
    if args.check:
        with open(path, encoding='utf-8') as fh:
            if fh.read() != text:
                raise SystemExit(f'{path} differs from a fresh build')
        print('check OK')
        return
    os.makedirs(OUT, exist_ok=True)
    with open(path, 'w', encoding='utf-8') as fh:
        fh.write(text)
    print(f'wrote {path}')


if __name__ == '__main__':
    sys.exit(main())
