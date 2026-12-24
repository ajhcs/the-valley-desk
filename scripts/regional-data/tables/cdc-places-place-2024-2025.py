"""Build cdc-places-place-2024-2025.csv.gz: CDC PLACES place-level model estimates (2024 and 2025 releases)
for every Census place that lies wholly or partly in the nine counties.
Usage: python3 cdc-places-place-2024-2025.py RAW_DIR [OUT.csv.gz]
RAW_DIR holds places_2024.json, places_2025.json (data.cdc.gov sd8v-uq83 and eav7-hnsx filtered by locationid)
and place_by_county_42_pa.txt / place_by_county_34_nj.txt (Census 2020 place-by-county code lists)."""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _resp_common import write

NINE = {'42': {'017', '029', '045', '091', '101'}, '34': {'005', '007', '015', '021'}}
CNAME = {'017': 'Bucks', '029': 'Chester', '045': 'Delaware', '091': 'Montgomery', '101': 'Philadelphia',
         '005': 'Burlington', '007': 'Camden', '015': 'Gloucester', '021': 'Mercer'}
RELEASES = (('places_2024.json', '2024'), ('places_2025.json', '2025'))
TYPES = {'CrdPrv': ('crude', 'crude prevalence'), 'AgeAdjPrv': ('age-adjusted', 'age-adjusted prevalence')}


def places(raw):
    out = {}
    for f in ('place_by_county_42_pa.txt', 'place_by_county_34_nj.txt'):
        for line in open(os.path.join(raw, f), encoding='utf-8').read().splitlines()[1:]:
            p = line.split('|')
            if p[2] in NINE[p[1]]:
                out.setdefault(p[1] + p[4], []).append((p[1] + p[2], p[3], p[6], p[0]))
    return out


def build(raw):
    pl = places(raw)
    rows = []
    for fname, rel in RELEASES:
        for r in json.load(open(os.path.join(raw, fname), encoding='utf-8')):
            lid = r['locationid']
            counties = sorted(pl[lid])
            fips, _, name, st = counties[0]
            if len(counties) > 1:
                name += ' (also in ' + ', '.join(CNAME[c[0][2:]] for c in counties[1:]) + ' County)'
            name += ', ' + st
            slug, tlabel = TYPES[r['datavaluetypeid']]
            base = dict(geo_type='place', geo_code=lid, geo_name=name, county_fips=fips, period=r['year'],
                        other='PLACES %s release · modeled · %s' % (rel, tlabel))
            rows.append(dict(base, measure=r['measureid'].lower() + '-' + slug,
                             measure_label='%s (%s)' % (r['measure'], tlabel), unit='percent of adults',
                             topic=r['category'], value=r['data_value'], low=r.get('low_confidence_limit', ''),
                             high=r.get('high_confidence_limit', ''), status='reported'))
    # population base, once per place and release
    seen = set()
    for fname, rel in RELEASES:
        for r in json.load(open(os.path.join(raw, fname), encoding='utf-8')):
            k = (r['locationid'], rel)
            if k in seen:
                continue
            seen.add(k)
            counties = sorted(pl[r['locationid']])
            fips, _, name, st = counties[0]
            if len(counties) > 1:
                name += ' (also in ' + ', '.join(CNAME[c[0][2:]] for c in counties[1:]) + ' County)'
            rows.append(dict(geo_type='place', geo_code=r['locationid'], geo_name=name + ', ' + st, county_fips=fips,
                             measure='places-total-population', measure_label='Total population used by PLACES',
                             unit='people', topic='Population', period='2020',
                             other='PLACES %s release' % rel, value=r['totalpopulation'], status='reported'))
    return rows


if __name__ == '__main__':
    raw = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cdc-places-place-2024-2025.csv.gz')
    print(write(build(raw), out), 'rows')
