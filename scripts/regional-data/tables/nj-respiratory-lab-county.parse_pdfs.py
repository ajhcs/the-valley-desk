"""Needs pdfplumber (not standard library). Usage: PY nj-respiratory-lab-county.parse_pdfs.py PDF_DIR OUT.json"""
import pdfplumber,sys,re,glob,json,os,datetime
RAW=sys.argv[1]
COUNTIES="ATLANTIC BERGEN BURLINGTON CAMDEN CAPE_MAY CUMBERLAND ESSEX GLOUCESTER HUDSON HUNTERDON MERCER MIDDLESEX MONMOUTH MORRIS OCEAN PASSAIC SALEM SOMERSET SUSSEX UNION WARREN".split()
out=[];bad=[]
for f in sorted(glob.glob(RAW+'/*.pdf')):
    pdf=pdfplumber.open(f)
    seen=set()
    for pg in pdf.pages:
        t=pg.extract_text() or ''
        if 'RSV Tests' not in t: continue
        m=re.search(r'SURVEILLANCE DATES?:\s*(\d+)/(\d+)/(\d{4})(?:\s*TO\s*(\d+)/(\d+)/(\d{4}))?',t); wk=re.search(r'MMWR WEEK (\d+)',t)
        if not m: bad.append((f,'nodate',0,[])); continue
        d=datetime.date(int(m[3]),int(m[1]),int(m[2])).isoformat()
        d2=datetime.date(int(m[6]),int(m[4]),int(m[5])).isoformat() if m[4] else d
        if d in seen: continue
        seen.add(d)
        rows={}
        for w in pg.extract_words():
            rows.setdefault(round(w['top']/3),[]).append(w)
        tab={}
        for k,ws in rows.items():
            ws.sort(key=lambda w:w['x0'])
            if ws[0]['x0']>30: continue
            name=[];nums=[]
            for w in ws:
                if re.fullmatch(r'\d+',w['text']) and w['x0']>150: nums.append(w)
                elif not nums and w['x0']<150: name.append(w['text'])
            n=' '.join(name).upper()
            if n in ('CAPE MAY',): n='CAPE_MAY'
            if n in COUNTIES or n=='STATE TOTAL' or n=='STATE TOTAL':
                cols=[None]*4
                for w in nums:
                    x=w['x0']; c=0 if x<240 else 1 if x<330 else 2 if x<405 else 3
                    cols[c]=int(w['text'])
                tab[n]=cols
        if len(tab)<22 or any(None in v for v in tab.values()):
            bad.append((f,d,len(tab),[k for k,v in tab.items() if None in v])); continue
        for n,v in tab.items(): out.append({'file':os.path.basename(f),'date':d,'date_end':d2,'mmwr_week':int(wk[1]),'county':n,'rsv_pos':v[0],'rsv_tests':v[1],'flu_pos':v[2],'flu_tests':v[3]})
json.dump({'rows':out,'bad':bad},open(sys.argv[2],'w'))
print(len(out),len(bad)); print(bad[:10])
