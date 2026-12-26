"""Build a portable read-only Parquet comparison. No network or extension installs."""
from decimal import Decimal
import json,hashlib,pathlib,sqlite3
import duckdb
db=duckdb.connect(':memory:',config={'threads':1,'memory_limit':'128MB','autoload_known_extensions':False,'autoinstall_known_extensions':False})
import pyarrow as pa, pyarrow.parquet as pq
if not __debug__: raise RuntimeError("Assertions must be enabled")
D=pathlib.Path(__file__).resolve().parent
dest=D/'places.parquet'
ans=json.loads((D/'answer.json').read_text(encoding='utf-8'))
raw=sqlite3.connect((D/'places.sqlite').as_uri()+'?mode=ro&immutable=1',uri=True)
raw.row_factory=sqlite3.Row
sql="""SELECT g.*,i.description,l.native_row,l.desk_trace
FROM county_grid g JOIN indicators i USING(indicator,survey_year)
LEFT JOIN links l USING(measure_id,county_fips,survey_year)
ORDER BY indicator,form,county_fips"""
rows=[dict(r)for r in raw.execute(sql)]
raw.close()
for r in rows:
    for k in ('estimate','low95','high95'):
        r[k]=Decimal(str(r[k])) if r[k]!=None else None
def column(k):
    nullable=k in ('estimate','low95','high95','native_row','desk_trace')
    typ=pa.decimal128(5,1) if k in ('estimate','low95','high95') else pa.int16() if k=='survey_year' else pa.string()
    return pa.field(k,typ,nullable=nullable)
schema=pa.schema([column(k)for k in rows[0]],metadata={k:ans[k] for k in ('notice','release','citation','rights','release_notes','as_checked','source_id')})
t=pa.Table.from_pylist(rows,schema=schema)
pq.write_table(t,dest,compression='zstd',version='2.6',write_statistics=True)
read=pq.read_table(dest,use_threads=False)
assert read.equals(t,check_metadata=True)
import os
os.chdir(D)
create,*queries=(D/'duck.sql').read_text(encoding='utf-8').split(';')
db.execute(create)
result=db.sql("SELECT * FROM places ORDER BY indicator,form,county_fips").fetchall()
assert result==[tuple(i.values()) for i in rows] and len(result)==720
checks=[]
for stmt in queries:
    if not stmt.strip():continue
    checks.append(db.sql(stmt).fetchall())
assert checks[0]==[(m,2022,9)for m in ans['indicators_full']]
assert checks[1]==[('reported',370,370),('unavailable_pa_2023',350,0)]
assert checks[2]==[('DIABETES',2023,None,None,None,'unavailable_pa_2023'),('SLEEP',2022,Decimal('38.6'),Decimal('32.5'),Decimal('44.3'),'reported')]
receipt=dict(pyarrow=pa.__version__,duckdb=duckdb.__version__,rows=len(result),fields=len(rows[0]),matches_sqlite=True,parquet_sha256=hashlib.sha256(dest.read_bytes()).hexdigest(),bytes=dest.stat().st_size,queries=checks)
(D/'column-check.json').write_text(json.dumps(receipt,indent=2,default=str)+'\n',encoding='utf-8',newline='\n')
print('Matched every SQLite field through Arrow and DuckDB. Parquet bytes:',receipt['bytes'], 'Rows:',receipt['rows'])
