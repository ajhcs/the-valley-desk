import unittest

from apply_enrichment import apply, facts
from enrich_names import canonical_funder
from institutions import load_reference
from project import ancestors, funders, selected_terms
import test_mechanical
from test_validate import publication
from validate import validate_record

REGISTRY = {row['id']: row for row in load_reference()}


class RecordShape(unittest.TestCase):
    def test_headings_keywords_and_main_subjects_stay_apart_and_complete(self):
        heading = lambda name, major='N', **more: {'descriptorName': name, 'majorTopic_YN': major, **more}
        record = {
            'meshHeadingList': {'meshHeading': [heading(f'Heading {i:02}') for i in range(15)] + [
                heading('Stroke', 'Y'), heading('Brain', meshQualifierList={'meshQualifier': [{'majorTopic_YN': 'Y'}]})]},
            'keywordList': {'keyword': ['strokes', 'Gait', 'gait', 'Recovery <i>in vivo</i>']},
        }
        terms, major, keywords = selected_terms(record)
        self.assertEqual((len(terms), major, keywords), (17, ['Stroke', 'Brain'], ['Gait', 'Recovery in vivo']))

    def test_funder_names_merge_only_when_they_name_the_same_funder(self):
        grants = [{'agency': a} for a in ('NCI NIH HHS', 'National Institutes of Health National Cancer Institute', 'NHLBI NIH HHS',
                                          'None', 'The authors received no specific funding for this work.')]
        self.assertEqual(funders({'grantsList': {'grant': grants}}),
                         ['National Cancer Institute', 'National Heart, Lung, and Blood Institute'])
        self.assertEqual(canonical_funder('National Institute of Mental Health and Neurosciences')[1],
                         'National Institute of Mental Health and Neurosciences')
        self.assertEqual(canonical_funder('Division of Materials Research')[1], 'National Science Foundation')

    def test_every_ancestor_is_named_once(self):
        tree = {'lab': {'parent': 'school'}, 'school': {'parent': 'university'}, 'university': {'parent': None}}
        self.assertEqual(ancestors({'lab'}, tree), {'school', 'university'})
        self.assertEqual(ancestors({'lab', 'school'}, tree), {'university'})


class NightlyRecord(unittest.TestCase):
    setUp = test_mechanical.MechanicalPublicationTest.setUp
    projector = test_mechanical.MechanicalPublicationTest.projector

    def test_a_new_paper_carries_the_same_fields(self):
        candidate = test_mechanical.fixture('The Wistar Institute, Philadelphia, PA 19104')
        record = candidate['observations'][0]['record']
        record['grantsList'] = {'grant': [{'agency': 'NCI NIH HHS', 'grantId': 'P30'}]}
        record['keywordList'] = {'keyword': ['Aphasia']}
        record['authorList']['author'] += [{'fullName': f'Person {i}'} for i in range(60)]
        row = self.projector().project(candidate).record
        self.assertEqual((row['terms'], row['keywords'], row['funders']), ([], ['Aphasia'], ['National Cancer Institute']))
        self.assertEqual(len(row['authors']), 61)
        self.assertEqual(row['authors'][0]['institutions'], ['wistar'])
        self.assertNotIn('institutions', row['authors'][1])
        validate_record(row | {'topic': 'Clinical care'}, REGISTRY, set(), {})


class Merge(unittest.TestCase):
    titles = {'doi:10.99999/a': ('Paper A', '2026-01'), 'doi:10.99999/b': ('Paper B', '2026-05-01')}

    def merge(self, new, **changes):
        old = publication('a', pmid='1', venue='Journal', **changes)
        row = apply(old, {'id': old['id'], 'terms': [], **new}, REGISTRY, self.titles)
        validate_record(row, REGISTRY, set(), {})
        return row

    def test_missing_values_change_nothing_and_links_stay_inside_the_directory(self):
        row = self.merge({'cites': ['doi:10.99999/b', 'doi:10.99999/gone'], 'cited_by': [4, '2026-12-23']})
        self.assertEqual((row['venue'], row['published'], row['retracted']), ('Journal', '2025-10', False))
        self.assertEqual(row['cites'], [{'id': 'doi:10.99999/b', 'title': 'Paper B'}])
        self.assertEqual(row['citations'], {'count': 4, 'source': 'Europe PMC', 'checked': '2026-12-23'})
        self.assertNotIn('cited_here', row)

    def test_a_cut_byline_is_completed_and_known_names_keep_their_spelling(self):
        shown = [{'name': f'Author {i}', 'orcid': None, 'regional': False} for i in range(10)] + [{'name': 'Kahn CE Jr', 'orcid': None, 'regional': True}]
        full = [[f'Author {i}', None] for i in range(39)] + [['Kahn CE', None]]
        row = self.merge({'authors': full, 'author_institutions': [[3, ['chop']]]}, authors=shown, author_count=40)
        self.assertEqual(len(row['authors']), 40)
        self.assertEqual((row['authors'][39]['name'], row['authors'][39]['regional']), ('Kahn CE Jr', True))
        self.assertEqual(row['authors'][3]['institutions'], ['chop'])
        # A source that spells the regional author another way does not replace the byline.
        other = self.merge({'authors': [[f'Other {i}', None] for i in range(40)]}, authors=shown, author_count=40)
        self.assertEqual(other['authors'], shown)

    def test_an_added_institution_rewrites_the_evidence_sentence(self):
        row = self.merge({'add_institutions': ['wistar'], 'author_institutions': [[0, ['chop', 'wistar']]]})
        self.assertEqual(row['institutions'], ['chop', 'wistar'])
        self.assertIn('on the PubMed record name', row['connection'])
        self.assertIn('Wistar', row['connection'])
        self.assertEqual(row['source'], 'https://pubmed.ncbi.nlm.nih.gov/1/')


class Collection(unittest.TestCase):
    def test_the_packed_file_is_complete_and_names_known_institutions(self):
        rows = facts()
        self.assertEqual(len(rows), 82801)
        self.assertGreater(sum(len(r['terms']) > 12 for r in rows.values()), 14000)
        for row in rows.values():
            self.assertLessEqual({s for _, slugs in row.get('author_institutions', []) for s in slugs}, REGISTRY.keys())
            self.assertLessEqual(set(row.get('major', [])), set(row['terms']))


if __name__ == '__main__':
    unittest.main()
