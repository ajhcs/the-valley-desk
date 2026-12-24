#!/usr/bin/env python3
"""Hospital quality context for the indexed hospital price files.

Reads the pinned CMS Care Compare files (November 12, 2026 release), checks
their bytes and sha256 against sources.json, joins them to the price-file ids
by CMS Certification Number (CCN) and writes out/hospital-quality.json.

    python3 -I build_quality.py [--raw RAW]           # write out/
    python3 -I build_quality.py [--raw RAW] --check   # compare with out/

Downloaded files are read as data only. Output is deterministic: sorted keys,
sorted rows, no timestamps.
"""
import argparse
import csv
import hashlib
import io
import json
import os
import re
import statistics
import sys
from decimal import Decimal, InvalidOperation

HERE = os.path.dirname(os.path.abspath(__file__))
CODE_MEANINGS = os.path.dirname(os.path.dirname(HERE))
REGIONAL = os.path.dirname(CODE_MEANINGS)
DEFAULT_RAW = '/workspace/build/builderbob/tvd-code-meanings-20261215/raw'
OUT = os.path.join(HERE, 'out')
OUT_FILE = 'hospital-quality.json'

PRICE_FILES = os.path.join(CODE_MEANINGS, 'drugs', 'price-files.json')
MATRIX = os.path.join(REGIONAL, 'hospital-coverage', 'matrix.json')
CROSSWALK = os.path.join(HERE, '..', 'hcris', 'ccn-crosswalk.json')
IDENTITIES = os.path.join(REGIONAL, 'hospital-coverage', 'roster', 'identities.jsonl')
COMMONS_RECORDS = [
    os.path.join(REGIONAL, 'waves', 'hospital-quality', 'records.jsonl'),
    os.path.join(REGIONAL, 'waves', 'hospital-quality-linked', 'records.jsonl'),
]

OP35 = ('OP_35_ADM', 'OP_35_ED')
STATES = ('NJ', 'PA')
CCN_RE = re.compile(r'^\d{6}$')
NUM_RE = re.compile(r'^-?\d+(\.\d+)?$')
DATE_RE = re.compile(r'^(\d{2})/(\d{2})/(\d{4})$')
MISSING = {
    '': 'blank',
    'Not Available': 'not_available',
    'Not Applicable': 'not_applicable',
}
COMPARED = {
    'Better Than the National Rate': 'better',
    'No Different Than the National Rate': 'no_different',
    'Worse Than the National Rate': 'worse',
    'Number of Cases Too Small': 'too_few_cases',
    'Not Available': 'not_available',
    # PCH files spell the categories with a lower-case "than".
    'Better than the National Rate': 'better',
    'No Different than the National Rate': 'no_different',
    'Worse than the National Rate': 'worse',
    'Not Applicable': 'not_applicable',
}


# ---------------------------------------------------------------- parsing

def parse_value(text):
    """Return (Decimal or None, status). Unknown text raises ValueError."""
    s = (text or '').strip()
    if s in MISSING:
        return None, MISSING[s]
    if NUM_RE.match(s):
        return Decimal(s), 'reported'
    raise ValueError(f'unexpected value {text!r}')


def number(d):
    """Decimal -> JSON number: int when integral, else float."""
    if d is None:
        return None
    if d == d.to_integral_value():
        return int(d)
    return float(d)


def parse_footnotes(text):
    """'1, 29' -> ['1', '29']; blank -> []. Order kept, duplicates dropped."""
    out = []
    for part in (text or '').split(','):
        p = part.strip()
        if p and p not in out:
            out.append(p)
    return out


def parse_date(text):
    s = (text or '').strip()
    if not s:
        return None
    m = DATE_RE.match(s)
    if not m:
        raise ValueError(f'unexpected date {text!r}')
    return f'{m.group(3)}-{m.group(1)}-{m.group(2)}'


def parse_compared(text):
    s = (text or '').strip()
    if s not in COMPARED:
        raise ValueError(f'unexpected comparison {text!r}')
    return COMPARED[s]


def is_ccn(identifier):
    return bool(CCN_RE.match(identifier or ''))


def median(values):
    vals = sorted(v for v in values if v is not None)
    if not vals:
        return None
    return statistics.median(vals)


# ---------------------------------------------------------------- inputs

def load_sources(path):
    with open(path, encoding='utf-8') as fh:
        return {s['id']: s for s in json.load(fh)}


def read_verified(raw, source):
    """Bytes of a pinned file after checking size and sha256."""
    path = os.path.join(raw, source['path'])
    with open(path, 'rb') as fh:
        data = fh.read()
    if len(data) != source['bytes']:
        raise SystemExit(f"{source['id']}: {len(data)} bytes, expected {source['bytes']}")
    digest = hashlib.sha256(data).hexdigest()
    if digest != source['sha256']:
        raise SystemExit(f"{source['id']}: sha256 {digest}, expected {source['sha256']}")
    return data


def csv_rows(data):
    text = data.decode('utf-8-sig')
    return list(csv.DictReader(io.StringIO(text, newline='')))


def file_sha256(path):
    with open(path, 'rb') as fh:
        return hashlib.sha256(fh.read()).hexdigest()


def price_file_ccns(price_files, matrix, identity_lines):
    """price-file id -> list of {site_id, identifiers:[(id, relationship)]}."""
    ccns = {}
    for line in identity_lines:
        if not line.strip():
            continue
        r = json.loads(line)
        if r['namespace'] == 'cms-ccn':
            ccns.setdefault(r['site_id'], set()).add((r['identifier'], r['relationship']))
    sites = {}
    for site in matrix['sites']:
        for match in site['domains'].get('prices', {}).get('matches', []):
            sid = match['subject_id']
            if sid.startswith('price-file:'):
                sites.setdefault(sid[len('price-file:'):], set()).add(site['id'])
    out = {}
    for f in price_files:
        out[f['id']] = [
            {'site_id': s, 'identifiers': sorted(ccns.get(s, ()))}
            for s in sorted(sites.get(f['id'], ()))
        ]
    return out


def file_quality_ccns(site_rows):
    """Six-digit CCNs for a price file, with their relationships, and others."""
    found, other = {}, set()
    for site in site_rows:
        for ident, rel in site['identifiers']:
            if is_ccn(ident):
                found.setdefault(ident, set()).add(rel)
            else:
                other.add(ident)
    return {k: sorted(v) for k, v in sorted(found.items())}, sorted(other)


def scope_of(relationships):
    """Whether CMS figures for the CCN describe this file's site or a wider provider."""
    if 'reporting-facility' in relationships:
        return 'facility'
    return 'provider'


# ---------------------------------------------------------------- measures

def general_info(rows, wanted):
    out = {}
    for r in rows:
        ccn = r['Facility ID'].strip()
        if ccn not in wanted:
            continue
        value, status = parse_value(r['Hospital overall rating'])
        out[ccn] = {
            'name_as_reported': r['Facility Name'].strip(),
            'state': r['State'].strip(),
            'county_as_reported': r['County/Parish'].strip(),
            'hospital_type': r['Hospital Type'].strip(),
            'ownership': r['Hospital Ownership'].strip(),
            'emergency_services': r['Emergency Services'].strip(),
            'overall_rating': {
                'stars': number(value),
                'status': status,
                'footnotes': parse_footnotes(r['Hospital overall rating footnote']),
            },
        }
    return out


def op35_hospital(rows, wanted):
    out = {}
    for r in rows:
        mid = r['Measure ID'].strip()
        ccn = r['Facility ID'].strip()
        if mid not in OP35 or ccn not in wanted:
            continue
        score, status = parse_value(r['Score'])
        low, _ = parse_value(r['Lower Estimate'])
        high, _ = parse_value(r['Higher Estimate'])
        den, _ = parse_value(r['Denominator'])
        out.setdefault(ccn, {})[mid] = {
            'rate_per_100': number(score),
            'status': status,
            'interval_low': number(low),
            'interval_high': number(high),
            'patients': number(den),
            'compared_to_national': parse_compared(r['Compared to National']),
            'footnotes': parse_footnotes(r['Footnote']),
            'period_start': parse_date(r['Start Date']),
            'period_end': parse_date(r['End Date']),
            '_score': score,
        }
    return out


def op35_national(rows):
    out = {}
    for r in rows:
        mid = r['Measure ID'].strip()
        if mid not in OP35:
            continue
        rate, _ = parse_value(r['National Rate'])
        counts = {}
        for key, col in (('better', 'Number of Hospitals Better'), ('no_different', 'Number of Hospitals Same'),
                         ('worse', 'Number of Hospitals Worse'), ('too_few_cases', 'Number of Hospitals Too Few')):
            counts[key] = number(parse_value(r[col])[0])
        out[mid] = {
            'measure_name': r['Measure Name'].strip(),
            'national_rate_per_100': number(rate),
            'national_hospitals': counts,
            'period_start': parse_date(r['Start Date']),
            'period_end': parse_date(r['End Date']),
        }
    return out


def op35_states(rows):
    out = {}
    for r in rows:
        mid, st = r['Measure ID'].strip(), r['State'].strip()
        if mid not in OP35 or st not in STATES:
            continue
        counts = {}
        for key, col in (('better', 'Number of Hospitals Better'), ('no_different', 'Number of Hospitals Same'),
                         ('worse', 'Number of Hospitals Worse'), ('too_few_cases', 'Number of Hospitals Too Few')):
            counts[key] = number(parse_value(r[col])[0])
        out.setdefault(mid, {})[st] = counts
    return out


def pch_rows(rows, wanted, value_cols):
    """Generic PCH hospital file reader: ccn -> measure id -> fields."""
    out = {}
    for r in rows:
        ccn = r['Facility ID'].strip()
        if ccn not in wanted:
            continue
        mid = (r.get('Measure ID') or r.get('HCAHPS Measure ID')).strip()
        entry = {
            'measure_name': (r.get('Measure Description') or r.get('Measure Name') or r.get('HCAHPS Question') or '').strip(),
            'period_start': parse_date(r['Start Date']),
            'period_end': parse_date(r['End Date']),
        }
        for key, col in value_cols:
            if col == 'Footnote' or col.endswith('Footnote'):
                entry[key] = parse_footnotes(r[col])
            elif col == 'Performance Category':
                entry[key] = parse_compared(r[col])
            else:
                value, status = parse_value(r[col])
                entry[key] = number(value)
                if key in ('rate', 'value', 'stars'):
                    entry['status'] = status
        out.setdefault(ccn, {})[mid] = entry
    return out


def pch_national(rows, value_cols):
    out = {}
    for r in rows:
        mid = r['Measure ID'].strip()
        entry = {
            'measure_name': r['Measure Description'].strip(),
            'period_start': parse_date(r['Start Date']),
            'period_end': parse_date(r['End Date']),
        }
        for key, col in value_cols:
            entry[key] = number(parse_value(r[col])[0])
        out[mid] = entry
    return out


def commons_star_ratings(lines):
    out = {}
    for line in lines:
        if '"hospital-overall-rating"' not in line:
            continue
        r = json.loads(line)
        f = r['fields']
        if f.get('measure_id') != 'hospital-overall-rating':
            continue
        out[f['facility_id']] = f.get('value')
    return out


# ---------------------------------------------------------------- build

def build(raw):
    sources = load_sources(os.path.join(HERE, 'sources.json'))
    data = {sid: read_verified(raw, s) for sid, s in sources.items() if 'path' in s and s.get('kind') != 'catalog'}
    rows = {sid: csv_rows(b) for sid, b in data.items()}

    with open(PRICE_FILES, encoding='utf-8') as fh:
        price_files = json.load(fh)['files']
    with open(MATRIX, encoding='utf-8') as fh:
        matrix = json.load(fh)
    with open(IDENTITIES, encoding='utf-8') as fh:
        identity_lines = fh.read().splitlines()
    mapping = price_file_ccns(price_files, matrix, identity_lines)
    # One mapping policy across the context folders: add the reviewed cost-report CCN for each file
    # (hcris/ccn-crosswalk.json) to whatever the coverage matrix gives.
    with open(CROSSWALK, encoding='utf-8') as fh:
        crosswalk = {row['id']: row['ccn'] for row in json.load(fh)['files'] if row.get('ccn')}
    for fid, ccn in crosswalk.items():
        if fid in mapping:
            mapping[fid] = mapping[fid] + [{'site_id': 'cost-report-crosswalk', 'identifiers': [(ccn, 'cost-report')]}]

    files_out, wanted = [], set()
    for f in sorted(price_files, key=lambda x: x['id']):
        ccns, other = file_quality_ccns(mapping[f['id']])
        wanted.update(ccns)
        files_out.append({
            'id': f['id'], 'name': f['name'], 'publisher': f['publisher'],
            'sites': [s['site_id'] for s in mapping[f['id']]],
            'ccns': [{'ccn': c, 'relationships': rels, 'scope': scope_of(rels)} for c, rels in ccns.items()],
            'other_identifiers': other,
        })

    general = general_info(rows['cms-hospital-general-information-2026-11'], wanted)
    op35 = op35_hospital(rows['cms-unplanned-visits-hospital-2026-11'], wanted)
    pch_ccns = {r['Facility ID'].strip() for r in rows['cms-pch-complications-visits-hospital-2026-11']} & wanted
    pch_parts = {
        'complications_and_visits': pch_rows(rows['cms-pch-complications-visits-hospital-2026-11'], pch_ccns, (
            ('cases', 'Total Cases'), ('compared_to_national', 'Performance Category'), ('rate', 'Rate'),
            ('interval_low', 'Interval Lower Limit'), ('interval_high', 'Interval Upper Limit'), ('footnotes', 'Footnote'))),
        'end_of_life_care': pch_rows(rows['cms-pch-palliative-hospital-2026-11'], pch_ccns, (
            ('cases', 'Total Cases'), ('rate', 'Rate'), ('footnotes', 'Footnote'))),
        'patient_engagement': pch_rows(rows['cms-pch-patient-engagement-hospital-2026-11'], pch_ccns, (
            ('cases', 'Total Cases'), ('rate', 'Rate'), ('footnotes', 'Footnote'))),
        'safety_and_infections': pch_rows(rows['cms-pch-hai-hospital-2026-11'], pch_ccns, (
            ('value', 'Score'), ('footnotes', 'Footnote'))),
    }
    hcahps = [r for r in rows['cms-pch-hcahps-hospital-2026-11'] if r['HCAHPS Measure ID'].strip().endswith('_STAR_RATING')]
    pch_parts['patient_survey_stars'] = pch_rows(hcahps, pch_ccns, (
        ('stars', 'Patient Survey Star Rating'), ('footnotes', 'Patient Survey Star Rating Footnote'),
        ('completed_surveys', 'Number of Completed Surveys'), ('response_rate_percent', 'Survey Response Rate Percent')))

    file_ids_by_ccn = {}
    for f in files_out:
        for c in f['ccns']:
            file_ids_by_ccn.setdefault(c['ccn'], []).append(f['id'])

    hospitals = []
    for ccn in sorted(wanted):
        g = general.get(ccn)
        h = {'ccn': ccn, 'price_file_ids': sorted(file_ids_by_ccn[ccn]), 'in_care_compare': g is not None}
        if g:
            h.update(g)
        ops = op35.get(ccn, {})
        h['op_35'] = {m: {k: v for k, v in e.items() if not k.startswith('_')} for m, e in sorted(ops.items())}
        if ccn in pch_ccns:
            h['pps_exempt_cancer_hospital'] = {part: vals.get(ccn, {}) for part, vals in pch_parts.items()}
        hospitals.append(h)

    # Cross-check every star rating against the Commons projection of the same pin.
    commons = {}
    for path in COMMONS_RECORDS:
        with open(path, encoding='utf-8') as fh:
            commons.update(commons_star_ratings(fh))
    compared = 0
    for h in hospitals:
        if h['ccn'] in commons and h['in_care_compare']:
            compared += 1
            if commons[h['ccn']] != h['overall_rating']['stars']:
                raise SystemExit(f"{h['ccn']}: star rating {h['overall_rating']['stars']} differs from Commons {commons[h['ccn']]}")

    # Footnote texts for codes that appear in the output.
    used = set()

    def collect(obj):
        if isinstance(obj, dict):
            for k, v in obj.items():
                if k == 'footnotes':
                    used.update(v)
                else:
                    collect(v)
        elif isinstance(obj, list):
            for v in obj:
                collect(v)
    collect(hospitals)
    crosswalk = {r['Footnote'].strip(): r['Footnote Text'].strip() for r in rows['cms-footnote-crosswalk-2026-11']}
    missing = sorted(used - set(crosswalk))
    if missing:
        raise SystemExit(f'footnotes without crosswalk text: {missing}')

    benchmarks = {
        'op_35': op35_national(rows['cms-unplanned-visits-national-2026-11']),
        'pch_complications_and_visits': pch_national(rows['cms-pch-complications-visits-national-2026-11'], (
            ('national_rate', 'National Rate'), ('hospitals_better', 'Better'), ('hospitals_no_different', 'No Different'),
            ('hospitals_worse', 'Worse'), ('hospitals_too_small', 'Too Small'))),
        'pch_end_of_life_care': pch_national(rows['cms-pch-palliative-national-2026-11'], (('national_rate', 'National Rate'),)),
        'pch_patient_engagement': pch_national(rows['cms-pch-patient-engagement-national-2026-11'], (('national_rate', 'National Rate'),)),
    }
    for mid, by_state in op35_states(rows['cms-unplanned-visits-state-2026-11']).items():
        benchmarks['op_35'][mid]['state_hospitals'] = by_state

    summary = summarize(files_out, hospitals, op35)
    summary['commons_star_ratings_compared'] = compared
    summary['commons_star_rating_mismatches'] = 0

    result = {
        'about': (
            'CMS Care Compare quality context for the hospitals behind the indexed price files, joined by CMS '
            'Certification Number (CCN). Overall star rating for every rated hospital; OP-35 admissions and ED visits '
            'for patients receiving outpatient chemotherapy (lower is better); and the PPS-exempt cancer hospital '
            'measures for Fox Chase Cancer Center. A CCN marked scope "provider" reports for a wider provider than '
            'the file\'s own site, so its figures are not campus figures.'),
        'release': '2026-11-12',
        'sources': sorted(sources),
        'inputs': {
            'price_files_sha256': file_sha256(PRICE_FILES),
            'matrix_sha256': file_sha256(MATRIX),
            'ccn_crosswalk_sha256': file_sha256(CROSSWALK),
            'identities_sha256': file_sha256(IDENTITIES),
        },
        'footnotes': {k: crosswalk[k] for k in sorted(used)},
        'benchmarks': benchmarks,
        'price_files': files_out,
        'hospitals': hospitals,
        'summary': summary,
    }
    return {OUT_FILE: json.dumps(result, indent=1, sort_keys=True, ensure_ascii=False) + '\n'}


def summarize(files_out, hospitals, op35):
    rated = [h for h in hospitals if h.get('in_care_compare') and h['overall_rating']['stars'] is not None]
    stars = {}
    for h in rated:
        key = str(h['overall_rating']['stars'])
        stars[key] = stars.get(key, 0) + 1
    unrated = {}
    for h in hospitals:
        if not h.get('in_care_compare'):
            unrated['not_in_care_compare'] = unrated.get('not_in_care_compare', 0) + 1
        elif h['overall_rating']['stars'] is None:
            key = 'footnote ' + ', '.join(h['overall_rating']['footnotes']) if h['overall_rating']['footnotes'] else 'no footnote'
            unrated[key] = unrated.get(key, 0) + 1
    by_ccn = {h['ccn']: h for h in hospitals}
    op = {}
    for mid in OP35:
        scores = [e[mid]['_score'] for e in op35.values() if mid in e and e[mid]['_score'] is not None]
        compared = {}
        for e in op35.values():
            if mid in e:
                c = e[mid]['compared_to_national']
                compared[c] = compared.get(c, 0) + 1
        op[mid] = {
            'hospitals_with_rate': len(scores),
            'median_rate_per_100': number(median(scores)),
            'lowest_rate_per_100': number(min(scores)) if scores else None,
            'highest_rate_per_100': number(max(scores)) if scores else None,
            'compared_to_national': dict(sorted(compared.items())),
        }

    def has_rating(c):
        h = by_ccn[c['ccn']]
        return h.get('in_care_compare') and h['overall_rating']['stars'] is not None

    def has_op35(c):
        return any(by_ccn[c['ccn']]['op_35'].get(m, {}).get('rate_per_100') is not None for m in OP35)

    return {
        'price_files': len(files_out),
        'price_files_with_ccn': sum(1 for f in files_out if f['ccns']),
        'price_files_with_star_rating': sum(1 for f in files_out if any(has_rating(c) for c in f['ccns'])),
        'price_files_with_op35_rate': sum(1 for f in files_out if any(has_op35(c) for c in f['ccns'])),
        'price_files_with_pch_measures': sum(1 for f in files_out if any('pps_exempt_cancer_hospital' in by_ccn[c['ccn']] for c in f['ccns'])),
        'price_files_without_ccn': sorted(f['id'] for f in files_out if not f['ccns']),
        'ccns': len(hospitals),
        'ccns_in_care_compare': sum(1 for h in hospitals if h.get('in_care_compare')),
        'star_ratings': dict(sorted(stars.items())),
        'not_rated': dict(sorted(unrated.items())),
        'median_star_rating': number(median([Decimal(h['overall_rating']['stars']) for h in rated])),
        'op_35': op,
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--raw', default=DEFAULT_RAW, help='raw download root (paths in sources.json are relative to it)')
    ap.add_argument('--check', action='store_true', help='compare with out/ instead of writing')
    args = ap.parse_args(argv)
    outputs = build(args.raw)
    if args.check:
        bad = []
        for name, text in sorted(outputs.items()):
            path = os.path.join(OUT, name)
            try:
                with open(path, encoding='utf-8') as fh:
                    if fh.read() != text:
                        bad.append(name)
            except FileNotFoundError:
                bad.append(name)
        if bad:
            print('differs: ' + ', '.join(bad), file=sys.stderr)
            return 1
        print('out/ matches')
        return 0
    os.makedirs(OUT, exist_ok=True)
    for name, text in sorted(outputs.items()):
        with open(os.path.join(OUT, name), 'w', encoding='utf-8', newline='\n') as fh:
            fh.write(text)
    print('wrote ' + ', '.join(sorted(outputs)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
