import os,pathlib,sys,subprocess,unittest,tempfile,json
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parent))
import shape_audit as S
from test_membership import doc,grp,pr,EIN,NPI
class Shape(unittest.TestCase):
    def test_structural(self):
        with tempfile.TemporaryDirectory(dir=os.environ['TMPDIR']) as td:
            folder=pathlib.Path(td)
            t=folder/'t'; t.write_text('npi '+NPI+'\nein '+EIN+'\n')
            old=S.M.scanner_binary()
            new,_=S.compile_audit(folder)
            def run(binary, data):
                return subprocess.run([binary,t],input=data,check=True,capture_output=True).stdout
            for bad in ({},[]):
                for field in ('location','provider_group_id','type','value'):
                    p=pr(1,grp([int(NPI)],EIN))
                    if field in ('location','provider_group_id'):p[field]=bad
                    else:p['provider_groups'][0]['tin'][field]=bad
                    data=doc([p])
                    after=json.loads(run(new,data).splitlines()[-1])
                    self.assertGreater(after['anomalies']['bad_type'],0)
                    before=json.loads(run(old,data).splitlines()[-1])
                    self.assertEqual(before['anomalies']['bad_type'],0)
            for data in (doc([pr(1,grp([int(NPI)],EIN))]),doc([pr(1,grp([123],EIN))]),doc([{'location':'https://example.org'}])):
                self.assertEqual(run(old,data),run(new,data))
if __name__=='__main__': unittest.main()
