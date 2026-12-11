import os, sys, unittest, tempfile, pathlib, hashlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import partial_pairs as P
from test_membership import pr,grp,doc,scan,rate,item,EIN,NPI,NPI2,OTHER_EIN,OTHER_NPI
H=[dict(artifact='H',ein=EIN,npis=[NPI],npis_complete=True)]

class Partial(unittest.TestCase):
    def group_test(self, groups, reasons=True):
        data=doc([pr(3,*groups)],[item(rate([3]))])
        with tempfile.TemporaryDirectory(dir=os.environ['TMPDIR']) as d:
            p=pathlib.Path(d)
            (p/'x').write_bytes(data)
            (p/'t').write_text('ein '+EIN+'\nnpi '+NPI+'\n')
            sha=hashlib.sha256(data).hexdigest()
            job=(sha,p/'x','tic_json',P.M.scanner_binary(),p/'t',d)
            _,_,_,mem,err,rc,lines=P.M.scan_one(job)
            run=P.M.new_run([sha])
            obs=P.M.rate_records(run,sha,lines,err,rc,mem,{})
            row=run['coverage'][0]
            self.assertEqual(P.eligible(row),reasons)
            if not reasons:
                with self.assertRaises(ValueError): P.check(job,row,H)
                return
            self.assertEqual([o['predicate'] for o in obs],['file_header'])
            result=P.check(job,row,H)[1]['H']
            with self.assertRaises(ValueError): P.check(job,dict(row,complete=True),H)
            return result
    def test_existential_only(self):
        x=self.group_test([grp([11,int(NPI)],EIN)])
        self.assertEqual(x['exact_pair_pointers'],['/provider_references/0/provider_groups/0'])
    def test_no_cross_group(self):
        x=self.group_test([grp([NPI],'12345678'),grp([OTHER_NPI],EIN)])
        self.assertEqual(x,{'readable_identifier_hit':True,'exact_pair_pointers':[]})
    def test_foreign_tax(self):
        x=self.group_test([grp([2],NPI,'npi')])
        self.assertTrue(x['readable_identifier_hit'])
        self.assertFalse(x['exact_pair_pointers'])
    def test_no_repair(self):
        x=self.group_test([grp([int(NPI[1:])],EIN[1:])])
        self.assertFalse(x['readable_identifier_hit'])
    def test_excludes_clean_and_structural(self):
        self.group_test([grp([NPI],EIN)],False)
        self.group_test([dict(grp([NPI,1],EIN),unexpected=True)],False)
        self.group_test([grp([NPI,1],EIN),dict(npi=[NPI])],False)
    def test_missing_hospital(self):
        for bad in [dict(ein=None),dict(npis=[]),dict(npis_complete=False)]:
            self.assertFalse(P.summarize([dict(H[0],**bad)],[]))
    def test_ineligible(self):
        for error in ['gzip:truncated','undefined_references','external_location:1','duplicate_key:1','bad_type:1','unexpected_provider_key:1']:
            self.assertFalse(P.eligible(dict(format='tic_in_network',complete=False,reasons=['unreadable_tin:3',error])))
if __name__=='__main__': unittest.main()
