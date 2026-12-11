"""Tests for the constraint engine: each rule fires when it should, and only then.
Run from this folder:  TMPDIR=<scratch> python3 -B -m unittest test_engine
"""
import datetime as dt, json, os, shutil, sys, tempfile, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import engine as G  # noqa: E402

T = dt.date(2026, 9, 1)
HOSP = 'https://hospital.example/'
INS = 'https://insurer.example/'
HSHA = 'a' * 64
SYS = 'ccn:390001'          # the facility is itself a labelling party
FAM = 'insurer-family:independence'


def label(**kw):
    l = {'label': 'label:x:Example Insurer:PPO', 'family': 'independence', 'family_entity': FAM,
         'hospital': 'Example Hospital', 'hospital_sha256': HSHA,
         'payer_text': 'Example Insurer', 'plan_text': 'PPO', 't': T}
    l.update(kw); return l


def rec(pred, args, url=HOSP, polarity='affirms', period=None, typed=None, qualifiers=None, tag=''):
    return G.Rec('reader', pred, polarity, args, typed or {}, qualifiers or [], period, url + 'page', [f'u/{pred}{tag}'])


def reg(prefix, party):
    u = G.urlsplit(prefix)
    return (u.scheme, u.hostname, [s for s in u.path.split('/') if s], party)


FACILITY = G.Res('facility', 'example hospital', {'party': 'label', 'artifact': HSHA}, SYS, 'judgment')
FAC_INS = G.Res('facility', 'example hospital', {'party': FAM}, SYS, 'judgment')   # the insurer's usage of the name
INSURER = G.Res('organization', 'example insurer', {'party': SYS}, FAM, 'judgment')
PPO = G.Res('product', 'personal choice ppo', {'party': SYS}, 'product:ibx:PA:group:Personal Choice PPO:2026', 'judgment')
HMO_NET = G.Res('network', 'commercial hmo', {'party': FAM}, 'network:ibx:hmo', 'judgment')


def evidence(*records, register=None, resolutions=(FACILITY,)):
    register = [reg(HOSP, SYS), reg(INS, FAM)] if register is None else list(register)
    ev = G.Evidence(records=list(records), register=register, resolutions=list(resolutions))
    for r in records:   # as load() does
        if r.predicate == 'document_date' and G.document_date_ok(r):
            ev.doc_dates.setdefault(r.root, []).append(r.period['as_of'])
    ev.index_plans = {'independence': {'COMMERCIAL PPO', 'COMMERCIAL HMO'}, 'amerihealth': {'ah:COMMERCIAL PPO'}}
    ev.index_files = {'independence': {'f1', 'f2'}}
    ev.index_dates = {'independence': [(dt.date(2026, 12, 10), dt.date(2026, 11, 1), False)]}
    return ev


def DEFN(**kw):
    args = {'party': '@publisher', 'payer_text': kw.pop('payer', 'Example Insurer'), 'label_text': 'PPO',
            'meaning_text': kw.pop('meaning', 'Personal Choice PPO')}
    return rec('label_means', args, period=kw.pop('period', {'as_of': '2026-08-01'}), **kw)


def DENY(network='COMMERCIAL HMO', facility='Example Hospital', **kw):
    return rec('network_includes_facility', {'insurer': '@publisher', 'network': network, 'facility': facility},
               url=kw.pop('url', INS), polarity=kw.pop('polarity', 'denies'), period=kw.pop('period', {'as_of': '2026-08-15'}), **kw)


class Rules(unittest.TestCase):
    def test_nothing_collected_everything_open(self):
        r = G.evaluate(label(), evidence(register=(), resolutions=()))
        self.assertEqual(r['status'], 'unresolved')
        self.assertTrue(all(r[k]['bottom'] for k in ('product', 'administration', 'files')))
        self.assertEqual(r['product']['index_plans'], 2)

    def test_R1_resolves_product(self):
        r = G.evaluate(label(), evidence(DEFN(), resolutions=[FACILITY, PPO]))
        self.assertEqual(r['product']['resolved'], PPO.entity); self.assertFalse(r['product']['bottom'])
        self.assertEqual(r['fired'][0]['rule'], 'R1')
        self.assertEqual(r['status'], 'unresolved')  # administration and files stay open

    def test_R1_needs_labelling_party(self):
        r = G.evaluate(label(), evidence(DEFN(url=INS), resolutions=[FACILITY, PPO]))
        self.assertTrue(r['product']['bottom']); self.assertIn('R1: publisher is not the labelling party', r['blocked'])

    def test_R1_needs_label_hospital_resolved(self):
        r = G.evaluate(label(), evidence(DEFN(), resolutions=[PPO]))
        self.assertIn('R1: publisher is not the labelling party', r['blocked'])

    def test_R1_needs_register(self):
        r = G.evaluate(label(), evidence(DEFN(), register=(), resolutions=[FACILITY, PPO]))
        self.assertIn('R1: publisher not in register', r['blocked'])

    def test_register_prefix_respects_host_and_segments(self):
        ev = evidence(register=[reg('https://hospital.example/prices', SYS)])
        for url, want in (('https://hospital.example.evil.test/prices/x', None), ('https://hospital.example/pricesX/y', None),
                          ('http://hospital.example/prices/x', None), ('https://hospital.example/prices/x', SYS)):
            self.assertEqual(G.publisher(G.Rec('reader', 'label_means', 'affirms', {}, {}, [], None, url, []), ev, 'strict'), want, url)

    def test_R1_label_text_must_match(self):
        r = G.evaluate(label(plan_text='HMO'), evidence(DEFN(), resolutions=[FACILITY, PPO]))
        self.assertIn('R1: label text differs', r['blocked'])

    def test_R1_meaning_must_resolve_in_scope(self):
        self.assertIn('R1: meaning not resolved', G.evaluate(label(), evidence(DEFN()))['blocked'])
        other = G.Res('product', 'personal choice ppo', {'party': 'system:OTHER'}, 'product:x', 'judgment')
        self.assertIn('R1: meaning not resolved', G.evaluate(label(), evidence(DEFN(), resolutions=[FACILITY, other]))['blocked'])
        wrong_type = G.Res('facility', 'personal choice ppo', {'party': SYS}, 'ccn:390002', 'judgment')
        self.assertIn('R1: meaning not resolved', G.evaluate(label(), evidence(DEFN(), resolutions=[FACILITY, wrong_type]))['blocked'])
        twin = G.Res('product', 'personal choice ppo', {'party': SYS}, 'product:y', 'judgment')
        self.assertIn('R1: meaning not resolved', G.evaluate(label(), evidence(DEFN(), resolutions=[FACILITY, PPO, twin]))['blocked'])

    def test_R1_conflicting_definitions_contradict(self):
        hmo = G.Res('product', 'keystone hmo', {'party': SYS}, 'product:hmo', 'judgment')
        r = G.evaluate(label(), evidence(DEFN(), DEFN(meaning='Keystone HMO', tag='2'), resolutions=[FACILITY, PPO, hmo]))
        self.assertEqual(r['status'], 'contradiction')

    def test_R1_qualified_or_undated_is_a_lead(self):
        q = [{'dimension': 'line_of_business', 'value': 'commercial', 'text': 'commercial'}]
        self.assertIn('R1: qualified; label scope unknown', G.evaluate(label(), evidence(DEFN(qualifiers=q), resolutions=[FACILITY, PPO]))['blocked'])
        self.assertIn('R1: undated', G.evaluate(label(), evidence(DEFN(period=None), resolutions=[FACILITY, PPO]))['blocked'])

    def test_persistence_factor(self):
        ev = evidence(DEFN(period={'as_of': '2026-04-01'}), resolutions=[FACILITY, PPO])  # 153 days before t; persists 183
        self.assertFalse(G.evaluate(label(), ev, factor=1.0)['product']['bottom'])
        self.assertTrue(G.evaluate(label(), ev, factor=0.5)['product']['bottom'])

    def test_R6_facility_name_needs_the_insurers_usage(self):
        self.assertIn('R6: facility not resolved', G.evaluate(label(), evidence(DENY(), resolutions=[FACILITY, HMO_NET]))['blocked'])

    def test_R6_needs_resolved_network(self):
        r = G.evaluate(label(), evidence(DENY(), resolutions=[FACILITY, FAC_INS]))
        self.assertIn('R6: network not resolved', r['blocked']); self.assertEqual(r['product']['index_plans'], 2)

    def test_R6_removes_only_resolved_candidates(self):
        r = G.evaluate(label(), evidence(DENY(), resolutions=[FACILITY, FAC_INS, HMO_NET]))
        self.assertIn('R6: denied network is not a resolved candidate', r['blocked'])  # index plan keys are not entities
        self.assertEqual(r['product']['index_plans'], 2)

    def test_R6_after_R1_gives_contradiction_in_any_order(self):
        net = G.Res('network', 'personal choice ppo', {'party': FAM}, PPO.entity, 'judgment')
        d = DENY(network='Personal Choice PPO')
        for recs in ((DEFN(), d), (d, DEFN())):
            r = G.evaluate(label(), evidence(*recs, resolutions=[FACILITY, FAC_INS, PPO, net]))
            self.assertEqual(r['status'], 'contradiction'); self.assertEqual(r['fired'][-1]['rule'], 'R6')

    def test_R6_other_facility_removes_nothing(self):
        other = G.Res('facility', 'other hospital', {'party': FAM}, 'ccn:390999', 'judgment')
        r = G.evaluate(label(), evidence(DENY(facility='Other Hospital'), resolutions=[FACILITY, other, HMO_NET]))
        self.assertEqual(r['fired'], []); self.assertEqual(r['contradictions'], [])

    def test_affirmations_never_remove(self):
        r = G.evaluate(label(), evidence(DENY(polarity='affirms'), resolutions=[FACILITY, FAC_INS, HMO_NET]))
        self.assertTrue(r['product']['bottom']); self.assertIn('R6: affirmative records never remove', r['blocked'])

    def test_contradiction_needs_overlap_and_this_label(self):
        res = [FACILITY, FAC_INS, HMO_NET]
        a, b = DENY(polarity='affirms'), DENY(tag='2')
        c = DENY(tag='3', period={'as_of': '2026-03-01'})
        self.assertEqual(G.evaluate(label(), evidence(a, b, resolutions=res))['status'], 'contradiction')
        self.assertEqual(G.evaluate(label(), evidence(a, c, resolutions=res))['contradictions'], [])
        other = G.Res('facility', 'other hospital', {'party': FAM}, 'ccn:390999', 'judgment')
        o1, o2 = DENY(facility='Other Hospital', polarity='affirms'), DENY(facility='Other Hospital', tag='2')
        self.assertEqual(G.evaluate(label(), evidence(o1, o2, resolutions=res + [other]))['contradictions'], [])

    def test_contract_records(self):
        res = [FACILITY, INSURER]
        notice = rec('contract_status', {'system': '@publisher', 'insurer': 'Example Insurer'},
                     typed={'status': 'terminating_notice', 'line_of_business': 'all'}, period={'as_of': '2026-06-01'})
        self.assertEqual(G.evaluate(label(), evidence(notice, resolutions=res))['contract'], {'status': 'no constraining evidence'})
        term = rec('contract_status', {'system': '@publisher', 'insurer': 'Example Insurer'},
                   typed={'status': 'terminated', 'line_of_business': 'all'}, period={'as_of': '2026-07-01'})
        r = G.evaluate(label(), evidence(term, resolutions=res))
        self.assertEqual(r['contract'], {'status': 'no constraining evidence'})   # no agreed document date: R8 cannot fire
        self.assertIn('R8: no agreed document date on or after the effective date', r['blocked'])
        stranger = rec('contract_status', {'system': '@publisher', 'insurer': 'Unrelated Insurer'},
                       typed={'status': 'terminated', 'line_of_business': 'all'}, period={'as_of': '2026-07-01'})
        self.assertIn('R8: parties not resolved to this label', G.evaluate(label(), evidence(stranger, resolutions=res))['blocked'])
        ma = rec('contract_status', {'system': '@publisher', 'insurer': 'Example Insurer'},
                 typed={'status': 'terminated', 'line_of_business': 'medicare_advantage'}, period={'as_of': '2026-07-01'})
        self.assertIn('R8: line of business medicare_advantage; label line of business unknown',
                      G.evaluate(label(), evidence(ma, resolutions=res))['blocked'])

    def test_contract_status_conflict_compares_status(self):
        res = [FACILITY, INSURER]
        mk = lambda st, tag: rec('contract_status', {'system': '@publisher', 'insurer': 'Example Insurer'},
                                 typed={'status': st, 'line_of_business': 'all'}, period={'as_of': '2026-07-01'}, tag=tag)
        self.assertEqual(G.evaluate(label(), evidence(mk('in_network', 'a'), mk('terminated', 'b'), resolutions=res))['status'], 'contradiction')
        self.assertEqual(G.evaluate(label(), evidence(mk('in_network', 'a'), mk('renewed', 'b'), resolutions=res))['contradictions'], [])

    def test_files_bottom_needs_complete_index_and_insured(self):
        ev = evidence(DEFN(), resolutions=[FACILITY, PPO])
        ev.index_dates = {'independence': [(dt.date(2026, 9, 5), dt.date(2026, 9, 1), True)]}
        r = G.evaluate(label(), ev)
        self.assertTrue(r['files']['bottom']); self.assertIn('R3: administration not resolved to insured', r['blocked'])
        ev.index_dates = {'amerihealth': [(dt.date(2026, 9, 5), dt.date(2026, 9, 1), True)]}  # other family's index
        self.assertIn('R3: no complete index of this family valid at t', G.evaluate(label(), ev)['blocked'])

    def test_bound_mode_is_an_upper_bound(self):
        ev = evidence(DEFN(), register=(), resolutions=())
        strict, bound = G.evaluate(label(), ev), G.evaluate(label(), ev, 'bound')
        self.assertTrue(strict['product']['bottom']); self.assertFalse(bound['product']['bottom'])

    def test_bound_mode_resolved_facility_still_removes(self):
        ev = evidence(DENY(), resolutions=[FACILITY, FAC_INS, HMO_NET])
        ev.records.append(DEFN()); ev.resolutions.append(G.Res('product', 'personal choice ppo', {'party': SYS}, HMO_NET.entity, 'judgment'))
        self.assertEqual(G.evaluate(label(), ev, 'bound')['status'], 'contradiction')

    def test_bound_mode_publishers_by_host(self):
        a = DENY(polarity='affirms', url='https://www.ibx.com/')
        b = DENY(tag='2', url='https://www.amerihealth.com/')
        self.assertEqual(G.evaluate(label(), evidence(a, b, resolutions=()), 'bound')['contradictions'], [])

    def test_affirmations_alone_remove_nothing_in_bound(self):
        self.assertTrue(G.evaluate(label(), evidence(DENY(polarity='affirms')), 'bound')['product']['bottom'])

    def test_candidates_are_per_family(self):
        r = G.evaluate(label(family='amerihealth', family_entity='insurer-family:amerihealth'), evidence(register=()))
        self.assertEqual(r['product']['index_plans'], 1); self.assertEqual(r['files']['candidates'], 0)

    def test_index_validity_window(self):
        r = G.evaluate(label(), evidence())  # t = Sep 1; retrieval Dec 10 - 92 = Sep 9; filename Nov 1 - 92 = Aug 1
        self.assertEqual(r['files']['index_valid_at_t'], {'from_retrieval': False, 'from_filename_date_lead': True})
        self.assertTrue(G.evaluate(label(), evidence(), factor=2.0)['files']['index_valid_at_t']['from_retrieval'])


def DOCDATE(as_of, root='doc1', url=HOSP, cue='Updated', excerpt=None, printed=None, document='@artifact'):
    printed = printed or as_of
    r = rec('document_date', {'document': document, 'cue': cue}, url=url, typed={'kind': 'updated'}, period={'as_of': as_of}, tag=as_of)
    r.root, r.raw_period = root, {'as_of': printed}
    r.excerpt = excerpt if excerpt is not None else f'Network news. {cue}: {printed}. Read more.'
    return r


def TERM(eff, root='doc1', lob='all'):
    r = rec('contract_status', {'system': '@publisher', 'insurer': 'Example Insurer'},
            typed={'status': 'terminated', 'line_of_business': lob}, period={'as_of': eff})
    r.root = root; return r


def ADMIN(kind, administrator=None, label_text='PPO', tag='', payer='Example Insurer', period=None):
    args = {'party': '@publisher', 'payer_text': payer, 'label_text': label_text}
    if administrator: args['administrator'] = administrator
    return rec('label_administration', args, typed={'administration': kind}, period=period or {'as_of': '2026-08-01'}, tag=tag)


IA = G.Res('organization', 'independence administrators', {'party': SYS}, 'ein:232233150', 'judgment')


class Additions(unittest.TestCase):
    """Draft 3.2: document dates for R8, label_administration (R1a), publisher register from resolutions."""
    RES = [FACILITY, INSURER]

    def test_R8_fires_with_agreed_document_date_on_or_after_effective(self):
        r = G.evaluate(label(), evidence(TERM('2026-07-01'), DOCDATE('2026-07-15'), resolutions=self.RES))
        self.assertEqual(r['contract']['status'], 'terminated_before_t'); self.assertEqual(r['fired'][0]['rule'], 'R8')

    def test_R8_document_date_must_be_after_effective_and_same_document(self):
        before = G.evaluate(label(), evidence(TERM('2026-07-01'), DOCDATE('2026-06-01'), resolutions=self.RES))
        self.assertIn('R8: no agreed document date on or after the effective date', before['blocked'])
        other_doc = G.evaluate(label(), evidence(TERM('2026-07-01'), DOCDATE('2026-07-15', root='doc2'), resolutions=self.RES))
        self.assertEqual(other_doc['contract'], {'status': 'no constraining evidence'})

    def test_R8_coarse_dates_compare_safely(self):
        # effective "2026-07" (could be Jul 31) vs document "2026-07" (could be Jul 1): not provably on or after
        r = G.evaluate(label(), evidence(TERM('2026-07'), DOCDATE('2026-07'), resolutions=self.RES))
        self.assertEqual(r['contract'], {'status': 'no constraining evidence'})
        r = G.evaluate(label(), evidence(TERM('2026-07'), DOCDATE('2026-08-01'), resolutions=self.RES))
        self.assertEqual(r['contract']['status'], 'terminated_before_t')

    def test_R8_not_before_effective(self):
        r = G.evaluate(label(t=dt.date(2026, 6, 1)), evidence(TERM('2026-07-01'), DOCDATE('2026-07-15'), resolutions=self.RES))
        self.assertEqual(r['contract'], {'status': 'no constraining evidence'})

    def test_R1a_insured_only(self):
        r = G.evaluate(label(), evidence(ADMIN('insured_only'), resolutions=self.RES))
        self.assertEqual(r['administration']['resolved'], ['insured']); self.assertFalse(r['administration']['bottom'])

    def test_R1a_self_funded_needs_resolved_administrator(self):
        r = G.evaluate(label(), evidence(ADMIN('self_funded_only', 'Independence Administrators'), resolutions=self.RES))
        self.assertIn('R1a: administrator not named or not resolved', r['blocked']); self.assertTrue(r['administration']['bottom'])
        r = G.evaluate(label(), evidence(ADMIN('both', 'Independence Administrators'), resolutions=self.RES + [IA]))
        self.assertEqual(r['administration']['resolved'], ['ein:232233150', 'insured'])

    def test_R1a_both_is_not_a_choice(self):
        r = G.evaluate(label(), evidence(ADMIN('insured_only'), ADMIN('both', 'Independence Administrators', tag='2'),
                                         resolutions=self.RES + [IA]))
        self.assertEqual(r['status'], 'contradiction'); self.assertNotEqual(r['administration']['resolved'], ['insured'])

    def test_R1a_change_over_time_removes_nothing(self):
        r = G.evaluate(label(), evidence(ADMIN('insured_only', period={'as_of': '2026-04-01'}),  # both valid at t; stated dates differ
                                         ADMIN('both', 'Independence Administrators', tag='2'), resolutions=self.RES + [IA]))
        self.assertEqual(r['contradictions'], []); self.assertTrue(r['administration']['bottom'])
        self.assertIn('R1a: statements differ over time (a change); nothing removed', r['blocked'])

    def test_R1a_insured_only_with_administrator_is_refused(self):
        r = G.evaluate(label(), evidence(ADMIN('insured_only', 'Independence Administrators'), resolutions=self.RES + [IA]))
        self.assertIn('R1a: insured_only names an administrator', r['blocked'])

    def test_label_match_needs_payer(self):
        r = G.evaluate(label(), evidence(ADMIN('insured_only', payer='AmeriHealth'), resolutions=self.RES))
        self.assertIn('R1a: label text differs', r['blocked'])
        r = G.evaluate(label(), evidence(DEFN(payer='AmeriHealth'), resolutions=[FACILITY, PPO]))
        self.assertIn('R1: label text differs', r['blocked'])

    def test_R1_definitions_differing_over_time_are_a_change(self):
        hmo = G.Res('product', 'keystone hmo', {'party': SYS}, 'product:hmo', 'judgment')
        r = G.evaluate(label(), evidence(DEFN(), DEFN(meaning='Keystone HMO', tag='2', period={'as_of': '2026-05-01'}),
                                         resolutions=[FACILITY, PPO, hmo]))
        self.assertEqual(r['contradictions'], []); self.assertTrue(r['product']['bottom'])

    def test_document_date_must_be_about_the_document_and_cued(self):
        for d in (DOCDATE('2026-07-15', document='Our 2019 brochure'),
                  DOCDATE('2026-07-15', cue='as of'),
                  DOCDATE('2026-07-15', cue='Copyright'),
                  DOCDATE('2026-07-15', excerpt='Updated our hospital list. Effective 2026-07-15 for members.')):
            r = G.evaluate(label(), evidence(TERM('2026-07-01'), d, resolutions=self.RES))
            self.assertEqual(r['contract'], {'status': 'no constraining evidence'}, d.args)
        ok = DOCDATE('2026-07-15', excerpt='Page last updated on July 15, 2026', printed='July 15, 2026', cue='Page last updated')
        self.assertEqual(G.evaluate(label(), evidence(TERM('2026-07-01'), ok, resolutions=self.RES))['contract']['status'], 'terminated_before_t')

    def test_document_date_earliest_of_several(self):
        r = G.evaluate(label(), evidence(TERM('2026-07-01'), DOCDATE('2026-07-15'), DOCDATE('2026-05-01'), resolutions=self.RES))
        self.assertEqual(r['contract'], {'status': 'no constraining evidence'})

    def test_undated_statement_takes_its_document_date(self):
        d = DEFN(period=None); d.root = 'doc1'
        r = G.evaluate(label(), evidence(d, DOCDATE('2026-08-01'), resolutions=[FACILITY, PPO]))
        self.assertEqual(r['product']['resolved'], PPO.entity)
        d = DEFN(period=None); d.root = 'doc1'   # two dates: must hold for both; 2025-12-01 + 183 days < t
        r = G.evaluate(label(), evidence(d, DOCDATE('2026-08-01'), DOCDATE('2025-12-01'), resolutions=[FACILITY, PPO]))
        self.assertIn('R1: not valid at t', r['blocked'])

    def test_R8_blocked_by_later_renewal(self):
        renewed = rec('contract_status', {'system': '@publisher', 'insurer': 'Example Insurer'},
                      typed={'status': 'renewed', 'line_of_business': 'all'}, period={'as_of': '2026-08-01'}, tag='r')
        r = G.evaluate(label(), evidence(TERM('2026-07-01'), DOCDATE('2026-07-15'), renewed, resolutions=self.RES))
        self.assertEqual(r['contract'], {'status': 'no constraining evidence'})
        self.assertIn('R8: a later in-network or renewed statement', r['blocked'])

    def test_R1a_conflict_is_a_contradiction(self):
        r = G.evaluate(label(), evidence(ADMIN('insured_only'), ADMIN('self_funded_only', 'Independence Administrators', tag='2'),
                                         resolutions=self.RES + [IA]))
        self.assertEqual(r['status'], 'contradiction')

    def test_R1a_needs_labelling_party_and_label_text(self):
        r = G.evaluate(label(), evidence(ADMIN('insured_only', label_text='HMO'), resolutions=self.RES))
        self.assertIn('R1a: label text differs', r['blocked'])
        a = ADMIN('insured_only'); a.url = INS + 'page'
        self.assertIn('R1a: publisher is not the labelling party', G.evaluate(label(), evidence(a, resolutions=self.RES))['blocked'])

    def test_R1a_insured_opens_R3(self):
        ev = evidence(ADMIN('insured_only'), DEFN(), resolutions=self.RES + [PPO])
        ev.index_dates = {'independence': [(dt.date(2026, 9, 5), dt.date(2026, 9, 1), True)]}
        r = G.evaluate(label(), ev)
        self.assertFalse(r['files']['bottom'])

    # --- publisher register: anchored evidence, nesting, shared hosts, parsing
    @staticmethod
    def prefix(v, e, ev_ids=('o1',), rule='judgment', raws=None):
        return G.Res('publisher_prefix', G.nkey(v), {'artifact': 'x'}, e, rule, [], v, set(ev_ids), raws or {v})

    @staticmethod
    def says(url, location, party='@publisher', oid='o1'):
        r = G.Rec('reader', 'publishes_at', 'affirms', {'party': party, 'location': location}, {}, [], None, url, [f'u/{oid}'])
        return oid, r

    NAME = G.Res('organization', 'example health', {'party': 'x'}, SYS, 'judgment')

    def test_register_root_by_self_identification(self):
        oid, o = self.says('https://hospital.example/about', 'hospital.example', party='Example Health')
        reg, bad = G.build_register([self.prefix('https://hospital.example', SYS), self.NAME], {oid: o})
        self.assertEqual(reg, [('https', 'hospital.example', [], SYS)]); self.assertEqual(bad, [])

    def test_register_root_from_a_parent_domain_mention(self):
        oid, o = self.says('https://www.hospital.example/', 'Hospital.example', party='Example Health')
        reg, _ = G.build_register([self.prefix('https://www.hospital.example', SYS), self.NAME], {oid: o})
        self.assertEqual(reg, [('https', 'www.hospital.example', [], SYS)])
        oid, o = self.says('https://www.hospital.example/', 'other.example', party='Example Health')   # names another domain
        self.assertEqual(G.build_register([self.prefix('https://www.hospital.example', SYS), self.NAME], {oid: o})[0], [])
        oid, o = self.says('https://www.hospital.example/', 'https://www.hospital.example/about', party='Example Health')  # a page, not the site
        self.assertEqual(G.build_register([self.prefix('https://www.hospital.example', SYS), self.NAME], {oid: o})[0], [])

    def test_urls_compare_as_a_browser_requests_them(self):
        a = G.clean_url('https://x.blob.core.windows.net/pricelist/Complete File/123 _abington.csv')
        self.assertEqual(a, G.clean_url('https://x.blob.core.windows.net/pricelist/Complete%20File/123%20_abington.csv'))
        self.assertEqual(G.clean_url('https://x.example/a%7e%2fb'), G.clean_url('https://x.example/a~%2Fb'))
        self.assertNotEqual(G.clean_url('https://x.example/a%2Cb'), G.clean_url('https://x.example/a,b'))   # reserved: as written
        self.assertNotEqual(G.clean_url('https://x.example/a%2Fb'), G.clean_url('https://x.example/a/b'))
        self.assertIsNone(G.clean_url('https://x.example/a/%2E%2e/b'))

    def test_register_delegation_must_be_exact(self):
        a_id, a = self.says('https://hospital.example/about', 'hospital.example', party='Example Health', oid='o1')
        b_id, b = self.says('https://hospital.example/prices', 'https://vendor.blob.core.windows.net/files/123_example.csv', oid='o2')
        res = [self.prefix('https://vendor.blob.core.windows.net/files', SYS, ['o2']), self.prefix('https://hospital.example', SYS, ['o1']), self.NAME]
        reg, _ = G.build_register(res, {a_id: a, b_id: b})
        self.assertNotIn('vendor.blob.core.windows.net', [h for _, h, _, _ in reg])   # one linked file does not grant the folder

    def test_register_root_needs_name_resolution_and_same_host(self):
        oid, o = self.says('https://hospital.example/about', 'hospital.example', party='Example Health')
        self.assertEqual(G.build_register([self.prefix('https://hospital.example', SYS)], {oid: o})[0], [])
        oid, o = self.says('https://elsewhere.example/', 'hospital.example', party='Example Health')
        self.assertEqual(G.build_register([self.prefix('https://hospital.example', SYS), self.NAME], {oid: o})[0], [])

    def test_register_delegation_and_its_order(self):
        a_id, a = self.says('https://hospital.example/about', 'hospital.example', party='Example Health', oid='o1')
        b_id, b = self.says('https://hospital.example/prices', 'https://storage.googleapis.com/example-mrf/', oid='o2')
        res = [self.prefix('https://storage.googleapis.com/example-mrf/', SYS, ['o2']), self.prefix('https://hospital.example', SYS, ['o1']), self.NAME]
        reg, bad = G.build_register(res, {a_id: a, b_id: b})
        self.assertIn(('https', 'storage.googleapis.com', ['example-mrf'], SYS), reg); self.assertEqual(bad, [])
        reg, _ = G.build_register(res[:1] + res[2:], {a_id: a, b_id: b})  # no root: the delegation has no anchor
        self.assertEqual(reg, [])

    def test_register_rejects_shared_hosts_and_bad_prefixes(self):
        oid, o = self.says('https://storage.googleapis.com/x', 'storage.googleapis.com', party='Example Health')
        reg, bad = G.build_register([self.prefix('https://storage.googleapis.com', SYS), self.NAME], {oid: o})
        self.assertEqual(reg, []); self.assertIn('shared host', bad[0])
        for v in ('http://h.example/', 'https://h.example/?a=1', 'https://h.example:abc/', 'https://h.example:443/', 'https://u@h.example/', 'h.example'):
            reg, bad = G.build_register([self.prefix(v, SYS)], {})
            self.assertEqual(reg, [], v); self.assertEqual(len(bad), 1, v)
        reg, bad = G.build_register([self.prefix('https://h.example/', SYS, rule='key_via_registry')], {})
        self.assertEqual(len(bad), 1)
        reg, bad = G.build_register([self.prefix('https://h.example/Jefferson', SYS, raws={'https://h.example/Jefferson', 'https://h.example/jefferson'})], {})
        self.assertIn('letter for letter', bad[0])

    def test_register_nested_prefix_of_another_party_is_dropped(self):
        a_id, a = self.says('https://www.ibx.example/', 'www.ibx.example', party='IBX', oid='o1')
        b_id, b = self.says('https://www.ibx.example/providers/jefferson', 'https://www.ibx.example/providers/jefferson', oid='o2')
        ibx = G.Res('organization', 'ibx', {'party': 'x'}, FAM, 'judgment')
        res = [self.prefix('https://www.ibx.example', FAM, ['o1']), self.prefix('https://www.ibx.example/providers/jefferson', SYS, ['o2']), ibx]
        reg, bad = G.build_register(res, {a_id: a, b_id: b})
        self.assertEqual(reg, [('https', 'www.ibx.example', [], FAM)])  # the system's prefix would need IBX's own pages: refused

    def test_publisher_refuses_odd_record_urls(self):
        ev = evidence(register=[reg('https://hospital.example/jefferson', SYS)])
        for url in ('https://hospital.example/jefferson/../evil', 'https://hospital.example/jefferson/%2e%2e/evil',
                    'https://u@hospital.example/jefferson/x', 'https://hospital.example:8443/jefferson/x'):
            self.assertIsNone(G.publisher(G.Rec('reader', 'label_means', 'affirms', {}, {}, [], None, url, []), ev, 'strict'), url)
        self.assertEqual(G.publisher(G.Rec('reader', 'label_means', 'affirms', {}, {}, [], None, 'https://hospital.example/jefferson/x', []), ev, 'strict'), SYS)


class Parties(unittest.TestCase):
    JEFF = 'system:jefferson-health'

    def aff(self, relation='operates', url=HOSP):
        return rec('affiliation', {'child': 'Example Hospital', 'parent': 'Jefferson Health'}, url=url,
                   typed={'relation': relation}, period={'as_of': '2026-08-01'})

    def res(self):
        return [FACILITY, G.Res('facility', 'example hospital', {'party': self.JEFF}, SYS, 'judgment'),
                G.Res('organization', 'jefferson health', {'party': self.JEFF}, self.JEFF, 'judgment')]

    def test_parent_publishing_its_own_affiliation_becomes_a_labelling_party(self):
        ev = evidence(self.aff(), register=[reg(HOSP, self.JEFF)], resolutions=self.res())
        self.assertEqual(G.label_parties(label(), ev, 'strict', 1.0), (SYS, {SYS, self.JEFF}))

    def test_every_name_in_a_shared_file_must_resolve(self):
        two = label(hospital='Example Hospital | Example Hospital East')
        self.assertEqual(G.label_parties(two, evidence(), 'strict', 1.0)[0], None)   # East unresolved: no facility
        east = G.Res('facility', 'example hospital east', {'party': 'label', 'artifact': HSHA}, SYS, 'judgment')
        self.assertEqual(G.label_parties(two, evidence(resolutions=[FACILITY, east]), 'strict', 1.0)[0], SYS)
        other = G.Res('facility', 'example hospital east', {'party': 'label', 'artifact': HSHA}, 'ccn:390002', 'judgment')
        self.assertEqual(G.label_parties(two, evidence(resolutions=[FACILITY, other]), 'strict', 1.0)[0], None)

    def test_the_file_poster_is_a_labelling_party(self):
        ev = evidence(register=[reg('https://files.example/pricelist/abc.csv', self.JEFF)], resolutions=[])
        ev.artifact_urls = {HSHA: 'https://files.example/pricelist/abc.csv'}
        self.assertEqual(G.label_parties(label(), ev, 'strict', 1.0), (None, {self.JEFF}))
        ev.artifact_urls = {'b' * 64: 'https://files.example/pricelist/abc.csv'}   # another file's bytes: no
        self.assertEqual(G.label_parties(label(), ev, 'strict', 1.0), (None, set()))

    def test_affiliation_needs_owning_relation_and_parent_as_publisher(self):
        ev = evidence(self.aff('administers_for'), register=[reg(HOSP, self.JEFF)], resolutions=self.res())
        self.assertEqual(G.label_parties(label(), ev, 'strict', 1.0)[1], {SYS})
        ev = evidence(self.aff(), register=[reg(HOSP, FAM)], resolutions=self.res())   # someone else's page
        self.assertEqual(G.label_parties(label(), ev, 'strict', 1.0)[1], {SYS})


class Membership(unittest.TestCase):
    EIN, NPI = '231352152', '1811992084'
    HFILE = 'https://files.example/pricelist/231352152_example_standardcharges.csv'

    def ev(self, groups, complete=True, updated='2026-10-31', retrieved='2026-12-10', registered=True, npi_complete=True,
           targets=None, verified=True):
        ev = evidence(register=[reg(HOSP, SYS), reg(INS, FAM)] + ([reg(self.HFILE, SYS)] if registered else []))
        ev.artifact_urls = {HSHA: self.HFILE}
        targets = targets or {'ein': [self.EIN], 'npi': [self.NPI]}
        ev.hosp_ids = {HSHA: {'npi': {self.NPI}, 'npi_complete': npi_complete, 'ein': self.EIN, 'ein_url': self.HFILE,
                              'targets': targets, 'verified': verified}}
        ev.index_files = {'independence': set()}
        for i, g in enumerate(groups):
            url = f'https://payer.example/f{i}.json.gz?Expires=1&Signature=x&Key-Pair-Id=y'
            ev.index_files['independence'].add(url)
            self.capture(ev, f'https://payer.example/f{i}.json.gz', f'{i:064d}', g, complete, updated, retrieved, targets, verified)
        return ev

    @staticmethod
    def capture(ev, url, sha, g, complete=True, updated='2026-10-31', retrieved='2026-12-10', targets=None, verified=True):
        targets = targets or {'ein': [Membership.EIN], 'npi': [Membership.NPI]}
        ev.rate_versions.setdefault(G.rate_key(url), set()).add((sha, retrieved))
        ev.rate_scans[sha] = {'complete': complete, 'reasons': [], 'updated': updated, 'targets': targets, 'verified': verified}
        ev.rate_groups[sha] = set(g)

    def files(self, ev, mode='strict', t=None, factor=1.0):
        return G.evaluate(label(t=t or dt.date(2026, 9, 15)), ev, mode, factor)['files']['membership']

    def test_absent_removed_pair_is_witness_other_listing_stays(self):
        m = self.files(self.ev([set(), {(self.EIN, self.NPI)}, {(self.EIN, '1999999999')}, {('111111111', self.NPI)}]))
        self.assertEqual((m['collected'], m['removed_R4'], m['witnesses_R5'], m['remaining']), (4, 1, 1, 3))
        self.assertEqual(m['stays'], {'lists the hospital, no billing pair': 2})

    def test_strict_needs_the_hospital_file_url_in_the_register(self):
        ev = self.ev([set()], registered=False)
        self.assertEqual(self.files(ev)['removed_R4'], 0)
        self.assertEqual(self.files(ev, 'bound')['removed_R4'], 1)

    def test_incomplete_untimely_uncovered_or_partial_npis_never_remove(self):
        self.assertEqual(self.files(self.ev([set()], complete=False))['stays'], {'scan incomplete': 1})
        self.assertEqual(self.files(self.ev([set()]), t=dt.date(2026, 3, 24))['stays'], {'file not valid at t': 1})
        self.assertEqual(self.files(self.ev([set()]), t=dt.date(2026, 6, 1), factor=2.0)['removed_R4'], 1)   # 184 days back
        self.assertEqual(self.files(self.ev([set()], targets={'ein': ['999999999'], 'npi': [self.NPI]}))['stays'],
                         {'scan did not cover these identifiers': 1})
        self.assertEqual(self.files(self.ev([set()], npi_complete=False))['removed_R4'], 0)

    def test_stale_declared_dates_do_not_extend_the_window(self):
        ev = self.ev([set()], updated='2020-08-01', retrieved='2026-12-10')
        self.assertEqual(self.files(ev, t=dt.date(2026, 3, 24))['stays'], {'file not valid at t': 1})
        self.assertEqual(self.files(ev, t=dt.date(2026, 9, 15))['removed_R4'], 1)       # retrieval minus 92 days
        ev = self.ev([set()], updated='2026-10-01', retrieved='2026-12-10')
        self.assertEqual(self.files(ev, t=dt.date(2026, 7, 15))['removed_R4'], 1)       # declared date minus 92 days

    def test_uncollected_files_stay(self):
        ev = self.ev([set()]); ev.index_files['independence'].add('https://payer.example/other.json.gz')
        m = self.files(ev)
        self.assertEqual((m['removed_R4'], m['stays']), (1, {'not collected': 1}))

    def test_every_capture_valid_at_t_must_be_absent(self):
        # two captures of one URL: the earlier lists the billing pair, the later does not; both valid at t
        ev = self.ev([set()], retrieved='2026-12-10', updated='2026-11-30')
        self.capture(ev, 'https://payer.example/f0.json.gz', 'a' * 64, {(self.EIN, self.NPI)}, retrieved='2026-11-01', updated='2026-11-01')
        m = self.files(ev, t=dt.date(2026, 11, 13))
        self.assertEqual((m['removed_R4'], m['witnesses_R5']), (0, 1))
        # an incomplete second capture keeps it too; one outside the window does not matter
        ev = self.ev([set()]); self.capture(ev, 'https://payer.example/f0.json.gz', 'b' * 64, set(), complete=False)
        self.assertEqual(self.files(ev)['stays'], {'scan incomplete': 1})
        ev = self.ev([set()]); self.capture(ev, 'https://payer.example/f0.json.gz', 'c' * 64, {(self.EIN, self.NPI)},
                                            retrieved='2025-01-01', updated='2025-01-01')
        self.assertEqual(self.files(ev)['removed_R4'], 1)

    def test_tax_id_npi_listing_keeps_the_file(self):
        self.assertEqual(self.files(self.ev([{('', self.NPI)}]))['stays'], {'lists the hospital, no billing pair': 1})

    def test_rate_key_keeps_queries_and_empty_segments_drops_signatures(self):
        k = G.rate_key
        self.assertNotEqual(k('https://p.example/download?file=a.json.gz'), k('https://p.example/download?file=b.json.gz'))
        self.assertNotEqual(k('https://p.example/a//b.json'), k('https://p.example/a/b.json'))
        self.assertEqual(k('https://p.example/a.json?Expires=1&Signature=s&Key-Pair-Id=k'), k('https://p.example/a.json'))
        self.assertEqual(k('https://p.example/a.json?X-Goog-Signature=s&X-Amz-Date=d&sig=z&se=1'), k('https://p.example/a.json'))
        self.assertEqual(k('https://P.example/%7Ea.json'), k('https://p.example/~a.json'))

    def test_strict_checks_the_register_on_the_ein_source_url(self):
        ev = self.ev([set()])
        ev.hosp_ids[HSHA]['ein_url'] = 'https://elsewhere.example/231352152_x_standardcharges.csv'
        self.assertEqual(self.files(ev)['removed_R4'], 0)
        ev.hosp_ids[HSHA]['ein_url'] = None
        self.assertEqual(self.files(ev)['removed_R4'], 0)

    def test_removal_needs_reproduced_runs(self):
        m = self.files(self.ev([set()], verified=False))
        self.assertEqual(m['removed_R4'], 0)
        ev = self.ev([set()]); ev.rate_scans['0' * 64]['verified'] = False
        self.assertEqual(self.files(ev)['stays'], {'absent, run not reproduced': 1})


class Time(unittest.TestCase):
    def test_coarse_as_of_is_narrow(self):
        # as_of a year, label_means persists 183/183: certain only between Dec 31 - 183 and Jan 1 + 183
        self.assertEqual(G.interval({'as_of': '2026'}, 'label_means', 1), (dt.date(2026, 7, 1), dt.date(2026, 7, 3)))
        lo, hi = G.interval({'as_of': '2026'}, 'network_includes_facility', 1)  # 183 forward, 0 back: empty
        self.assertGreater(lo, hi)
        self.assertEqual(G.interval({'as_of': '2026-05'}, 'label_means', 0), (dt.date(2026, 5, 31), dt.date(2026, 5, 1)))

    def test_open_ended_periods_are_capped(self):
        lo, hi = G.interval({'from': '2020-01-01'}, 'network_includes_facility', 1)
        self.assertEqual((lo, hi), (dt.date(2020, 1, 1), dt.date(2020, 7, 2)))
        lo, hi = G.interval({'to': '2015-06-30'}, 'network_includes_facility', 1)
        self.assertEqual(lo, dt.date(2015, 6, 30))
        self.assertEqual(G.interval({'from': '2026-02', 'to': '2026-06'}, 'label_means', 0), (dt.date(2026, 2, 28), dt.date(2026, 6, 1)))

    def test_coarse_dates_never_contradict(self):
        a = DENY(polarity='affirms', period={'as_of': '2026-05'}); b = DENY(tag='2', period={'as_of': '2026-05'})
        self.assertFalse(G.overlaps(a, b))
        self.assertTrue(G.overlaps(DENY(period={'as_of': '2026-05-03'}), DENY(period={'from': '2026-05-01', 'to': '2026-05-09'})))


class Loading(unittest.TestCase):
    def test_agreement_needs_different_unit_and_coder(self):
        self.assertFalse(G.independent([('u1', 'a', 0), ('u2', 'a', 0)]))
        self.assertFalse(G.independent([('u1', 'a', 0), ('u1', 'b', 0)]))
        self.assertTrue(G.independent([('u1', 'a', 0), ('u2', 'a', 0), ('u1', 'b', 0)]))  # u2/a and u1/b differ in both
        self.assertTrue(G.independent([('u1', 'a', 0), ('u2', 'b', 0)]))

    def test_receipt_check(self):
        d = tempfile.mkdtemp(dir=os.environ.get('TMPDIR'))
        try:
            run = os.path.join(d, 'abc'); os.makedirs(run)
            json.dump({'run_id': 'abc'}, open(os.path.join(run, 'RUN.json'), 'w')); open(os.path.join(run, 'observations.jsonl'), 'w').write('{}\n')
            self.assertEqual(G.receipt_ok(run), (False, 'no readable receipt'))
            sys.path.insert(0, os.path.join(G.SPEC, 'extractors')); import common; sys.path.pop(0)
            json.dump({'run_id': 'abc', 'code_sha256': 'x'}, open(os.path.join(run, 'RUN.json'), 'w'))
            common.write_receipt(run)
            self.assertTrue(G.receipt_ok(run)[0])
            open(os.path.join(run, 'observations.jsonl'), 'a').write('{}\n')
            self.assertFalse(G.receipt_ok(run)[0])
        finally:
            shutil.rmtree(d)

    def test_index_url_mapping(self):
        self.assertEqual(G.index_info('https://storage.googleapis.com/ihg-dart-edw-mrf-prod-public/ahnj/2026-11-01_ahnj_index.json')[1:],
                         ('amerihealth', dt.date(2026, 11, 1)))
        self.assertEqual(G.index_info('https://evil.test/ihg-dart-edw-mrf-prod-public/qcc/2026-11-01_x'), (None, None, None))
        self.assertEqual(G.index_info(None), (None, None, None))


if __name__ == '__main__':
    unittest.main()
