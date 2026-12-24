"""Extract NJ county drug-death tables from the OCSME / NJ CARES PDFs (needs pdfplumber).
usage: extract_nj.py RAW_NJCARES_DIR OUT.json  -- image-only PDFs (2012, 2013, 2016 confirmed; 2021 suspected)
are transcribed by hand below and checked against the printed TOTAL row."""
import json,re,sys,hashlib,pdfplumber
D,OUT=sys.argv[1],sys.argv[2]
COUNTIES=['ATLANTIC','BERGEN','BURLINGTON','CAMDEN','CAPE MAY','CUMBERLAND','ESSEX','GLOUCESTER','HUDSON','HUNTERDON','MERCER','MIDDLESEX','MONMOUTH','MORRIS','OCEAN','PASSAIC','SALEM','SOMERSET','SUSSEX','UNION','WARREN']
MAN={ # hand transcription, county order as COUNTIES, printed total
 ('confirmed',2012):([81,75,67,139,24,26,102,58,73,8,38,100,90,53,126,61,9,20,18,43,12],1223),
 ('confirmed',2013):([84,91,70,160,30,22,132,71,77,8,48,85,85,46,154,64,5,32,13,45,14],1336),
 ('confirmed',2016):([171,99,96,200,32,53,271,88,127,20,59,182,164,71,253,108,18,44,36,98,31],2221),
 ('suspected',2021):([188,220,162,335,63,68,408,110,207,30,138,254,174,84,242,155,25,56,32,145,28],3124)}
def text(f):
    return '\n'.join((p.extract_text() or '') for p in pdfplumber.open(f'{D}/{f}.pdf').pages)
def norm(s): return re.sub(r'\s+','',s).upper()
out={}
def check(key,vals,total):
    assert len(vals)==21,(key,len(vals)); assert sum(vals)==total,(key,sum(vals),total)
    out[f'{key[0]}-{key[1]}']={'counties':dict(zip(COUNTIES,vals)),'printed_total':total}
for k,(v,t) in MAN.items(): check(k,v,t)
# confirmed text tables: first number after the county name is TOTAL
for yr,f in ((2014,'2014-DRUG-RELATED-DEATHS'),(2015,'2015-DRUG-RELATED-DEATHS'),(2017,'NJ-DRUG-RELATED-DEATHS-2017'),(2018,'NJ-DRUG-RELATED-DEATHS-2018'),(2019,'NJ-DRUG-RELATED-DEATHS-2019'),(2020,'2020-NJ-Confirmed-Overdose-Deaths-12-31-20'),(2021,'2021-NJ-Confirmed-Overdose-Deaths-12-31-21')):
    vals={};tot=None
    for l in text(f).splitlines():
        m=re.match(r'^([A-Za-z ]+?)\s+(\d+)\b',l)
        if not m: continue
        n=norm(m[1])
        for c in COUNTIES:
            if norm(c)==n: vals[c]=int(m[2])
        if n=='TOTAL': tot=int(m[2])
    check(('confirmed',yr),[vals[c] for c in COUNTIES],tot)
# suspected monthly tables: 12 months + total
for yr,f in ((2018,'2018-NJ-Suspected-Overdose-Deaths-01.14.19'),(2019,'2019-NJ-Suspected-Overdose-Deaths-12.31.19'),(2020,'2020-NJ-Suspected-Overdose-Deaths-12-31-20'),(2022,'2022-NJ-Suspected-Overdose-Deaths-12-31-22')):
    vals={};tot=None
    for l in text(f).splitlines():
        m=re.match(r'^([A-Za-z ]+?)\s+((?:\d+\s+){12}\d+)\s*$',l)
        if not m: continue
        nums=[int(x) for x in m[2].split()]; assert sum(nums[:12])==nums[12],(f,l)
        n=norm(m[1])
        for c in COUNTIES:
            if norm(c)==n: vals[c]=nums[12]
        if n=='TOTAL': tot=nums[12]
    check(('suspected',yr),[vals[c] for c in COUNTIES],tot)
shas={f:hashlib.sha256(open(f'{D}/{f}','rb').read()).hexdigest() for f in sorted(__import__('os').listdir(D)) if f.endswith('.pdf')}
json.dump({'series':out,'pdf_sha256':shas},open(OUT,'w'),indent=1,sort_keys=True)
print({k:v['printed_total'] for k,v in sorted(out.items())})
