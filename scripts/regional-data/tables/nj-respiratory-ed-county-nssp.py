#!/usr/bin/env python3
"""Build nj-respiratory-ed-county-nssp.csv.gz from CDC's NSSP emergency department trajectories (data.cdc.gov rdmq-nq56).

Usage: nj-respiratory-ed-county-nssp.py RAW_DIR [OUT_FILE]
RAW_DIR holds nssp_county.json: rows of the dataset whose fips is one of the nine counties (Socrata JSON).
The publisher reports one value per Health Service Area (HSA) and repeats it for every county in the HSA; it publishes
categories, not percentages, in this dataset. Categories become ordinal values (level 1 Very Low .. 5 Very High; trend -1
Decreasing, 0 No Change, +1 Increasing) and the publisher's word is kept in `other`. 'Data Unavailable' -> status missing.
Both states are included on the same definition so New Jersey counties sit beside Pennsylvania counties.
"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _resp_common import write, COUNTIES

LEVEL = {'Very Low': 1, 'Low': 2, 'Moderate': 3, 'High': 4, 'Very High': 5}
TREND = {'Decreasing': -1, 'No Change': 0, 'Increasing': 1}
PATHS = [('flu', 'influenza', 'Influenza'), ('rsv', 'rsv', 'RSV'), ('covid', 'covid', 'COVID-19')]


def main(raw, out):
    data = json.load(open(os.path.join(raw, 'nssp_county.json')))
    rows = []
    for r in data:
        fips = r['fips'].zfill(5)
        if fips not in COUNTIES:
            continue
        period = r['week_end'][:10]
        for short, trend_key, label in PATHS:
            for kind, field, mapping, unit in (
                    ('level', 'ed_%s_level' % short, LEVEL, 'activity level (1 very low to 5 very high)'),
                    ('trend', 'ed_trends_%s' % trend_key, TREND, 'weekly trend (-1 decreasing, 0 no change, 1 increasing)')):
                word = r.get(field, '')
                base = dict(geo_type='county', geo_code=fips, geo_name=COUNTIES[fips].split(',')[0], county_fips=fips,
                            measure='ed-%s-%s' % (short, kind),
                            measure_label='%s emergency department visits, %s' % (label, 'activity level' if kind == 'level' else 'weekly trend'),
                            unit=unit, topic='Respiratory illness', period=period)
                mark = 'health service area %s · modeled category' % r['hsa_nci_id']
                if word in mapping:
                    rows.append({**base, 'other': '%s · %s' % (word, mark), 'value': mapping[word], 'status': 'reported'})
                elif word == 'Data Unavailable':
                    rows.append({**base, 'other': mark, 'status': 'missing'})
                else:
                    raise ValueError('unexpected category %r' % word)
    # CDC publishes nothing for a health service area where too few hospitals report; say so once, in
    # the dataset's notes, instead of loading weeks of empty rows.
    silent = {fips for fips in COUNTIES if not any(r['geo_code'] == fips and r['status'] == 'reported' for r in rows)}
    if silent != {'42017', '42029', '42045', '42091', '42101'}:
        raise ValueError('the counties CDC has no data for have changed: review the notes')
    return write([r for r in rows if r['geo_code'] not in silent], out)


if __name__ == '__main__':
    raw = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'nj-respiratory-ed-county-nssp.csv.gz')
    print(main(raw, out))
