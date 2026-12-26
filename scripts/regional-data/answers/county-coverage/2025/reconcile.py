"""Rebuild the PLACES edition from five preserved public responses. No fetch.
Run in a copy with Python 3.10+ and SQLite 3.37+. No other dependencies.
"""
import csv, json, hashlib, pathlib, sqlite3, collections, urllib.parse
from decimal import Decimal
from itertools import product
if not __debug__: raise RuntimeError("Assertions must be enabled")
here=pathlib.Path(__file__).resolve().parent
raw=here/'raw'
def read(name):return json.loads((raw/(name+'.json')).read_text(encoding='utf-8'))
def sha(f):return hashlib.sha256(f.read_bytes()).hexdigest()
def write(name,x): (here/name).write_text(json.dumps(x,ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n')
def table(name,rows):
    with (here/name).open('w',encoding='utf-8',newline='') as f:
        w=csv.DictWriter(f,fieldnames=rows[0].keys());w.writeheader();w.writerows(rows)
def unique(rows,key):
    out={}
    for r in rows:
        k=key(r)
        if k in out:raise ValueError('Duplicate key '+str(k))
        out[k]=r
    return out
sources={n:read(n+'.meta') for n in ('cdc','desk','desk-export','desk-measures','sample-trace')}
for n,m in sources.items():
    assert sha(raw/(n+('.csv' if n=='desk-export' else '.json')))==m['sha256']
fips={'42017':'Bucks','42029':'Chester','42045':'Delaware','42091':'Montgomery','42101':'Philadelphia','34005':'Burlington','34007':'Camden','34015':'Gloucester','34021':'Mercer'}
d=read('desk');s=d['sources'][0];release=s['release']['id'];assert len(d['sources'])==1
assert release=='regional:cdc-swc5-untb@2026-12-21-f70494f4bc185220'
measures=read('desk-measures'); dic=unique(measures['measures'],lambda x:x['id'])
mappings=unique(dic.values(),lambda x:tuple(x['source_field'].split('/')))
assert len(dic)==len(mappings)==measures['total']==80
def local_key(r):return (*dic[r['measure_id']]['source_field'].split('/'),r['period'],r['county_fips'])
def native_key(r):return r['measureid'],r['datavaluetypeid'],r['year'],r['locationid']
native=unique(read('cdc'),native_key)
public=unique(d['observations'],local_key)
with (raw/'desk-export.csv').open(encoding='utf-8-sig',newline='') as stream:
    exported=unique(csv.DictReader(stream),local_key)
assert native.keys()==public.keys()==exported.keys()
assert len(public)==d['total']==370 and d['from']==0
series=collections.defaultdict(list)
for k,c in native.items():
    code,mode,y,geo=k
    a,b=public[k],exported[k]
    assert set(a)==set(b)
    assert c['locationname']==a['geo_name']==a['county']==fips[geo] and a['geo_id']=='county:'+geo
    assert a['geo_type']=='county' and not any(a[i] for i in ('age','race','sex','other','marks'))
    assert a['dataset_id']==s['id'] and a['unit']==c['data_value_unit']=='%' and c['datasource']=='BRFSS'
    assert c['stateabbr']==('PA' if geo.startswith('42') else 'NJ') and not c.get('data_value_footnote')
    assert a['value_status']=='reported' and a['suppressed']==0
    for f,v in a.items():
        if f not in ('low','value','high'):assert str(v if v is not None else '')==b[f],(k,f,v,b[f])
    for f,field in [('value','data_value'),('low','low_confidence_limit'),('high','high_confidence_limit')]:
        assert Decimal(str(a[f]))==Decimal(b[f])==Decimal(c[field]),(k,f)
    assert 0<=a['low']<=a['value']<=a['high']<=100
    series[code,mode].append(c)
assert set(series)==set(mappings)
ids=sorted({k[0] for k in series})
forms=('AgeAdjPrv','CrdPrv')
assert len(ids)==40 and set(series)==set(product(ids,forms))
grid=[];coverage=[];flat=[]
for code in ids:
    ys={r['year'] for mode in forms for r in series[code,mode]}
    assert len(ys)==1
    year=next(iter(ys))
    loc=[{r['locationid'] for r in series[code,mode]} for mode in forms]
    assert loc[0]==loc[1] and loc[0]=={g for g in fips if year=='2022' or g.startswith('34')}
    first=series[code,forms[0]][0]
    assert all(r['measure']==first['measure'] for mode in forms for r in series[code,mode])
    coverage.append(dict(indicator=code,description=first['measure'],survey_year=int(year),pa_counties=sum(g.startswith('42') for g in loc[0]),nj_counties=sum(g.startswith('34') for g in loc[0]),counties_both_forms=len(loc[0])))
    for mode in forms:
        m=mappings[code,mode]
        assert m['period_start']==m['period_end']==year and m['n']==len(loc[0])
        for g,name in fips.items():
            k=(code,mode,year,g);r=native.get(k)
            base=dict(indicator=code,form=mode,survey_year=int(year),county_fips=g,county=name,state='PA' if g.startswith('42') else 'NJ',unit='%',estimate=float(r['data_value']) if r else None,low95=float(r['low_confidence_limit']) if r else None,high95=float(r['high_confidence_limit']) if r else None,coverage='reported' if r else 'unavailable_pa_2023',measure_id=m['id'],release_id=release)
            grid.append(base)
            if r:
                query=urllib.parse.urlencode(dict(locationid=g,measureid=code,datavaluetypeid=mode,year=year))
                trace=urllib.parse.urlencode(dict(measure_id=m['id'],geo_id='county:'+g,period=year,release=release))
                flat.append({**base,'description':r['measure'],'estimate_type':r['data_value_type'],'source':'CDC PLACES 2025, BRFSS','native_row':'https://data.cdc.gov/resource/swc5-untb.json?'+query,'desk_trace':'https://thevalleydesk.org/api/data/v1/provenance?'+trace})
full=[a['indicator'] for a in coverage if a['counties_both_forms']==9]
assert full==['COLON_SCREEN','DENTAL','MAMMOUSE','SLEEP','TEETHLOST']
assert len(grid)==720 and len(flat)==370
assert len([r for r in grid if r['coverage']=='unavailable_pa_2023'])==350
sample=next(i for i in flat if i['indicator']=='SLEEP' and i['form']=='AgeAdjPrv' and i['county_fips']=='42017')
t=read('sample-trace')['value']
assert sample['release_id']==t['release'] and sample['native_row']==t['native_row']['query']
assert [sample[x] for x in ('estimate','low95','high95')]==[t[x] for x in ('value','low','high')]==[38.6,32.5,44.3]
table('coverage.csv',coverage);table('grid.csv',grid);table('observations.csv',flat)
guidance = dict(sleep_definition="Adults aged 18 or older who report usually getting less than seven hours of sleep per 24 hours, on average.",
    definition_url="https://www.cdc.gov/places/measure-definitions/health-risk-behaviors.html",
    interpretation="Modeled prevalence. Do not use the estimates to track local changes over time. Do not convert age-adjusted rates to head counts.",
    guidance_url="https://www.cdc.gov/places/faqs/index.html")
sleep=[{**r,**guidance,"source_notice":s["notice"]} for r in flat if r['indicator']=='SLEEP' and r['form']=='AgeAdjPrv']
assert len(sleep)==9
table('sleep.csv',sleep)
work=here/'places.building.sqlite'
if work.exists():raise FileExistsError('Unfinished SQLite build exists. Run in a clean copy.')
db=sqlite3.connect(work)
db.executescript((here/'schema.sql').read_text(encoding='utf-8'))
def fill(name,records):
    cols=list(records[0]);sql='INSERT INTO '+name+' ('+','.join(cols)+') VALUES ('+','.join('?' for _ in cols)+')'
    db.executemany(sql,(list(i.values()) for i in records))
fill('indicators',coverage);fill('county_grid',grid)
fill('links',[{f:r[f] for f in ['measure_id','county_fips','survey_year','native_row','desk_trace']} for r in flat])
db.execute('INSERT INTO source VALUES(?,?,?,?,?)',(release,s['title'],s['source_url'],s['notice'],sources['cdc']['utc']))
db.commit()
assert db.execute('PRAGMA integrity_check').fetchone()[0]=='ok' and not db.execute('PRAGMA foreign_key_check').fetchall()
assert db.execute('SELECT count(*) FROM observations').fetchone()[0]==len(native)
assert [r[0]for r in db.execute('SELECT indicator FROM comparable ORDER BY indicator')]==full
db.close()
work.replace(here/'places.sqlite')
doc=dict(question='Which indicators in CDC PLACES 2025 cover all nine Valley Desk counties?',status='2025 edition',edition_url='https://thevalleydesk.org/discover/data/answers/county-coverage/2025',corrections=[],guidance=guidance,as_checked=sources['desk']['utc'],release=release,source_id='swc5-untb',scope=list(fips),rule='Both crude and age-adjusted estimates must be present, for the same survey year, in every county.',indicators_total=40,indicators_full=full,rows_reported=len(flat),rows_unavailable=350,reason='The 35 indicators based on 2023 BRFSS have no Pennsylvania estimates in this release.',example=sample,notice=s['notice'],rights=s['license'],citation=s['citation'],release_notes='https://www.cdc.gov/places/current-release-notes/index.html',inputs=sources,outputs={n:sha(here/n) for n in ('coverage.csv','grid.csv','observations.csv','sleep.csv','places.sqlite','schema.sql','query.sql')})
write('answer.json',doc)
print('Verified CDC x Desk JSON x CSV identities, percentages and bounds:',len(native),'rows')
print('All nine counties in both forms:',len(full),'of 40 ->',full,'Release',release)
