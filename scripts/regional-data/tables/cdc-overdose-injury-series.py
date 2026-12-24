"""Build cdc-overdose-injury-series.csv.gz: drug-overdose, suicide, homicide and firearm death series for the
nine counties, Pennsylvania, New Jersey and the nation, from CDC/NCHS data.cdc.gov datasets.
Usage: python3 cdc-overdose-injury-series.py RAW_DIR [OUT.csv.gz]
RAW_DIR holds the JSON files fetched by public-health/scripts/fetch_overdose.py (WORK folder)."""
import calendar, json, os, re, sys
from datetime import date, datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _resp_common import write

COUNTY_STATE = {'42': 'PA', '34': 'NJ'}
NINE = {'42017', '42029', '42045', '42091', '42101', '34005', '34007', '34015', '34021'}
INTENTS = {'All_Homicide': ('homicide', 'Homicide'), 'All_Suicide': ('suicide', 'Suicide'),
           'Drug_OD': ('drug-overdose', 'Drug overdose (unintentional or undetermined intent)'), 'FA_Deaths': ('firearm-injury', 'Firearm injury'),
           'FA_Homicide': ('firearm-homicide', 'Firearm homicide'), 'FA_Suicide': ('firearm-suicide', 'Firearm suicide')}
STATE_NAMES = {'Pennsylvania': ('state', '42', 'Pennsylvania', ''), 'New Jersey': ('state', '34', 'New Jersey', ''),
               'United States': ('nation', 'US', 'United States', '')}
TOPIC = 'Injury and violence mortality'


def load(raw, name):
    return json.load(open(os.path.join(raw, name), encoding='utf-8'))


def ttm_period(text):
    a, b = (datetime.strptime(p, '%B, %Y').date() for p in text.split(' to '))
    b = b.replace(day=calendar.monthrange(b.year, b.month)[1])
    return '%s/%s' % (a.replace(day=1).isoformat(), b.isoformat())


def geo(code5):
    if code5 in NINE:
        return 'county', code5, code5
    if code5 in ('42', '34'):
        return 'state', code5, ''
    return 'nation', 'US', ''


def miov(rows, kind):
    out = []
    for r in rows:
        if kind == 'nation':
            if r['type'] == 'month':
                continue
            period = r['period'][:4] if r['type'] == 'year' else ttm_period(r['ttm_date_range'])
            count, rate, modeled, ci = r['count'], r['rate'], '0', None
        else:
            if r['period'] == 'TTM':
                period = ttm_period(r['ttm_date_range'])
            else:
                period = r['period']
            count, rate, modeled, ci = r['count_sup'], r['rate'], r.get('rate_m', '0'), r.get('rate_m_ci')
        gt, gc, cf = geo(r['geoid'] if kind != 'nation' else 'US')
        if gt == 'county':
            continue  # The live CDC county dataset (cdc-psx4-wq38) already carries these rows.
        gname = r.get('name', 'United States')
        slug, label = INTENTS[r['intent']]
        analysis = datetime.fromisoformat(r['data_as_of']).date().isoformat()
        base = dict(geo_type=gt, geo_code=gc, geo_name=gname, county_fips=cf if gt == 'county' else '',
                    topic=TOPIC, period=period)
        if count == '1-9':
            out.append(dict(base, measure=slug + '-deaths', measure_label=label + ' deaths', unit='deaths',
                            other='CDC injury dashboard · analysis ' + analysis, low='1', high='9',
                            value='', status='suppressed'))
        else:
            out.append(dict(base, measure=slug + '-deaths', measure_label=label + ' deaths', unit='deaths',
                            other='CDC injury dashboard · analysis ' + analysis, value=count, status='reported'))
        marks = ['CDC injury dashboard', 'analysis ' + analysis]
        low = high = ''
        if float(modeled) == 1:
            m = re.fullmatch(r'(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)', ci or '')
            if not m:
                raise ValueError('modeled rate without interval')
            low, high = m.groups()
            marks.insert(1, 'modeled')
        out.append(dict(base, measure=slug + '-rate', measure_label=label + ' death rate',
                        unit='deaths per 100,000 people', other=' · '.join(marks), value=clean(rate),
                        low=low, high=high, status='reported'))
    return out


def clean(v):
    f = float(v)
    return ('%.6f' % f).rstrip('0').rstrip('.')


def build(raw):
    out = []
    # 1. NCHS county model, 2003-2021
    for r in load(raw, 'od_county_model_rpvx-m2md.json'):
        code = r['fips'].zfill(5)
        base = dict(geo_type='county', geo_code=code, geo_name=r['county'], county_fips=code, topic=TOPIC, period=r['year'])
        out.append(dict(base, measure='drug-poisoning-age-adjusted-rate',
                        measure_label='Drug poisoning death rate, age-adjusted, all intents (NCHS)',
                        unit='deaths per 100,000 people', other='NCHS county model · modeled',
                        value=clean(r['model_based_death_rate']), low=clean(r['lower95ci']),
                        high=clean(r['upper95ci']), status='reported'))
        out.append(dict(base, measure='drug-poisoning-model-population', measure_label='Population used by the NCHS county model',
                        unit='people', other='NCHS county model', value=r['population'], status='reported'))
    # 2. NCHS state and national tables, 1999-2018
    for r in load(raw, 'od_state_nchs_44rk-q6r2.json'):
        gt, gc, gn, cf = STATE_NAMES[r['state']]
        base = dict(geo_type=gt, geo_code=gc, geo_name=gn, county_fips=cf, topic=TOPIC, period=r['year'],
                    other='NCHS state tables · final counts')
        out.append(dict(base, measure='drug-poisoning-age-adjusted-rate',
                        measure_label='Drug poisoning death rate, age-adjusted, all intents (NCHS)',
                        unit='deaths per 100,000 people', value=clean(r['ageadjrate']), low=clean(r['alcl']),
                        high=clean(r['aucl']), status='reported'))
        out.append(dict(base, measure='drug-poisoning-deaths', measure_label='Drug poisoning deaths, all intents (NCHS)',
                        unit='deaths', value=r['deaths'], status='reported'))
    # 3. CDC injury dashboard
    out += miov(load(raw, 'miov_county_psx4-wq38.json'), 'county')
    out += miov(load(raw, 'miov_state_fpsi-y8tj.json'), 'state')
    out += miov(load(raw, 'miov_national_t6u2-f84c.json'), 'nation')
    # 4. VSRR provisional county counts, 12 months ending
    for r in load(raw, 'vsrr_county_gb4e-yj24.json'):
        end = r['monthendingdate'][:10]
        y, m = int(end[:4]), int(end[5:7])
        sy, sm = (y, m - 11) if m > 11 else (y - 1, m + 1)
        period = '%04d-%02d-01/%s' % (sy, sm, end)
        code = r['fips'].zfill(5)
        marks = ['VSRR provisional', 'analysis ' + r['data_as_of'][:10], 'pending %.1f%%' % float(r['percentage_of_records_pending'])]
        if r.get('historicaldatacompletenessnote'):
            marks.append('completeness note')
        out.append(dict(geo_type='county', geo_code=code, geo_name=r['countyname'] + ' County, ' + r['st_abbrev'], county_fips=code,
                        measure='drug-overdose-deaths-12mo-provisional',
                        measure_label='Drug overdose deaths in the 12 months ending, all intents (provisional, by residence)',
                        unit='deaths', topic=TOPIC, period=period, other=' · '.join(marks),
                        value=r['provisional_drug_overdose'], status='reported'))
    # 5. VSRR provisional state and national counts
    for r in load(raw, 'vsrr_state_xkb8-kh2a.json'):
        if r['indicator'] != 'Number of Drug Overdose Deaths':
            continue
        gt, gc, gn, cf = {'PA': STATE_NAMES['Pennsylvania'], 'NJ': STATE_NAMES['New Jersey'], 'US': STATE_NAMES['United States']}[r['state']]
        mo = list(calendar.month_name).index(r['month'])
        end = date(int(r['year']), mo, calendar.monthrange(int(r['year']), mo)[1])
        sy, sm = (end.year, mo - 11) if mo > 11 else (end.year - 1, mo + 1)
        period = '%04d-%02d-01/%s' % (sy, sm, end.isoformat())
        base = dict(geo_type=gt, geo_code=gc, geo_name=gn, county_fips=cf, topic=TOPIC, period=period)
        out.append(dict(base, measure='drug-overdose-deaths-12mo-provisional',
                        measure_label='Drug overdose deaths in the 12 months ending, all intents (provisional, by residence)',
                        unit='deaths', other='VSRR provisional · %s%% complete' % clean(r['percent_complete']),
                        value=r['data_value'], status='reported'))
        out.append(dict(base, measure='drug-overdose-deaths-12mo-predicted',
                        measure_label='Drug overdose deaths in the 12 months ending, all intents (adjusted for reporting delay)',
                        unit='deaths', other='VSRR provisional · modeled · predicted', value=r['predicted_value'], status='reported'))
    return out


if __name__ == '__main__':
    raw = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cdc-overdose-injury-series.csv.gz')
    print(write(build(raw), out), 'rows')
