#!/usr/bin/env python3
"""Build nj-overdose-deaths.csv.gz from nj-overdose-deaths.source.json (standard library only).
usage: nj-overdose-deaths.py RAW_DIR   (RAW_DIR unused; the source JSON beside this file holds the values
extracted by nj-overdose-deaths-extract.py from the NJ CARES / OCSME PDFs, checked against printed totals)."""
import csv,gzip,io,json,os,sys
H=os.path.dirname(os.path.abspath(__file__))
src=json.load(open(os.path.join(H,'nj-overdose-deaths.source.json')))['series']
COLS='geo_type,geo_code,geo_name,county_fips,measure,measure_label,unit,topic,period,sex,race,age,other,value,low,high,status'.split(',')
REG={'BURLINGTON':'34005','CAMDEN':'34007','GLOUCESTER':'34015','MERCER':'34021'}
M={'confirmed':('ocsme-drug-related-deaths','Drug-related deaths counted by the NJ medical examiner (OCSME)','deaths'),
   'suspected':('njcares-suspected-drug-deaths','Suspected drug deaths reported to NJ CARES','deaths')}
rows=[]
def add(gt,code,name,cf,m,lab,unit,per,other,val):
    rows.append([gt,code,name,cf,m,lab,unit,'Overdose',per,'','','',other,str(val),'','','reported'])
for key,d in src.items():
    kind,yr=key.split('-'); m,lab,unit=M[kind]
    other={'confirmed':'OCSME review of toxicology','suspected':'suspected · preliminary'}[kind]
    if kind=='confirmed' and int(yr)<=2013: other='includes suicides and one homicide · OCSME review of toxicology'
    for c,f in REG.items(): add('county',f,c.title()+' County',f,m,lab,unit,yr,other,d['counties'][c])
    add('state','34','New Jersey','',m,lab,unit,yr,other,d['printed_total'])
# NJ Department of Health SUDORS, New Jersey residents, unintentional overdoses only (state figures printed by the publisher)
for yr,n,src_ in ((2022,3174,'press'),(2023,2814,'slide'),(2024,2063,'press'),(2025,1558,'press')):
    add('state','34','New Jersey','','njdoh-sudors-resident-overdose-deaths','Unintentional drug overdose deaths of New Jersey residents (NJ Department of Health SUDORS)','deaths',str(yr),'residence · unintentional only',n)
for yr,r in ((2023,'29.2'),(2024,'20.8'),(2025,'15.5')):
    add('state','34','New Jersey','','njdoh-sudors-resident-overdose-rate','Unintentional drug overdose death rate of New Jersey residents, age-adjusted (NJ Department of Health SUDORS)','deaths per 100,000',str(yr),'residence · unintentional only · age-adjusted',r)
rows.sort(key=lambda r:(r[4],r[0],r[1],r[8]))
keys=set()
for r in rows:
    k=(r[4],r[1],r[8],r[12]); assert k not in keys,k; keys.add(k)
b=io.StringIO(); w=csv.writer(b,lineterminator='\n'); w.writerow(COLS); w.writerows(rows)
out=os.path.join(H,'nj-overdose-deaths.csv.gz')
with open(out,'wb') as f:
    with gzip.GzipFile(filename='',mode='wb',fileobj=f,mtime=0) as g: g.write(b.getvalue().encode())
print(len(rows),'rows',out)
