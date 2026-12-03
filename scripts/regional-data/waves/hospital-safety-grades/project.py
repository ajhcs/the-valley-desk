"""Project reviewed text-link references and facility classifications. No network requests."""
import csv
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
COVERAGE = HERE.parents[1] / 'hospital-coverage'
GRADE = 'leapfrog-hospital-safety-grade-lookup'
SURVEY = 'leapfrog-hospital-survey-lookup'
METHOD = 'https://www.hospitalsafetygrade.org/media/file/Safety-Grade-Methodology-Fall-2026-110926-r2.pdf#page=5'
POS_LAYOUT = 'https://data.cms.gov/sites/default/files/2023-07/0ca58d5d-7914-4532-b22d-41741d3e6151/P.QWB.POSQ.OTHER.LAYOUT.MAR23.pdf#page=1'
TYPES = {
    'long_term_care', 'mental_health', 'rehabilitation', 'freestanding_pediatric',
    'federal', 'rural_emergency', 'critical_access',
}
PROFILE_TYPES = {
    'profile': (GRADE, 'hospital_safety_grade_profile_lookup', 'https://www.hospitalsafetygrade.org/h/'),
    'survey_profile': (SURVEY, 'hospital_survey_profile_lookup', 'https://ratings.leapfroggroup.org/facility/details/'),
}


def national_lookup():
    return dict(id='hospital-safety-grades:leapfrog-lookup', source_id=GRADE,
                subject_id='publisher:the-leapfrog-group', subject_type='publisher',
                record_type='publisher_lookup', period_start=None, period_end=None,
                county_fips=None, status='reported', source_record_id='hospital-safety-grade-lookup',
                source_url='https://www.hospitalsafetygrade.org/', source_locator='Hospital Safety Grade public lookup',
                fields=dict(lookup_title='Leapfrog Hospital Safety Grade', access='publisher_lookup',
                            hospital_grade_imported=False, geographic_scope='National lookup',
                            permissions_url='https://www.hospitalsafetygrade.org/terms-of-use',
                            licensing_url='https://www.hospitalsafetygrade.org/Licensure/DataLicense'))


def write_jsonl(path, rows):
    path.write_text(''.join(json.dumps(r, ensure_ascii=False, separators=(',', ':'))+'\n' for r in rows))


def project():
    sites = {r['site_id']: r for r in map(json.loads, (COVERAGE/'roster/sites.jsonl').read_text().splitlines())}
    records, links, seen = [national_lookup()], [], set()
    with (HERE/'site-references.csv').open(newline='') as stream:
        for ref in csv.DictReader(stream):
            site_id, kind, value = ref['site_id'], ref['reference_type'], ref['value']
            site = sites[site_id]
            source, record_type, prefix = PROFILE_TYPES.get(kind, (GRADE, 'hospital_safety_grade_type_exclusion', ''))
            key = (source, site_id)
            if key in seen or not site['in_hospital_denominator'] or not ref['identity_evidence_url'].startswith('https://'):
                raise ValueError(f'Invalid or duplicate hospital linkage: {key}')
            seen.add(key)
            subject = 'site:'+site_id
            fields = dict(site_id=site_id, facility_name=site['name'],
                          identity_evidence_url=ref['identity_evidence_url'], identity_locator=ref['identity_locator'],
                          hospital_grade_imported=False, survey_result_imported=False)
            if kind == 'type_exclusion':
                if value not in TYPES:
                    raise ValueError(f'Unsupported grade exclusion: {value}')
                url = METHOD
                fields.update(access='outside_grade_program_type', facility_category=value,
                              methodology_edition='Fall 2026', methodology_url=METHOD)
                if ref['identity_locator'].startswith('CMS Provider of Services'):
                    fields['provider_type_dictionary_url'] = POS_LAYOUT
                locator = 'Fall 2026 methodology, Eligible Hospitals, PDF page 5. '+ref['identity_locator']
            elif kind in PROFILE_TYPES and value.startswith(prefix):
                url = value
                fields['access'] = 'publisher_profile_lookup'
                locator = ref['identity_locator']
            else:
                raise ValueError(f'Unrecognized link kind or destination: {site_id}, {kind}')
            period = '2026' if kind == 'type_exclusion' else None
            records.append(dict(id=f'hospital-safety-grades:{kind}:{site_id}', source_id=source, subject_id=subject,
                                subject_type='hospital-site', record_type=record_type, period_start=period,
                                period_end=period, county_fips=site['county_fips'], status='reported',
                                source_record_id=site_id, source_url=url, source_locator=locator, fields=fields))
            links.append(dict(site_id=site_id, source_id=source, subject_id=subject, scope='site',
                              evidence_url=ref['identity_evidence_url'], source_locator=ref['identity_locator']))
    write_jsonl(HERE/'records.jsonl', records)
    write_jsonl(COVERAGE/'links/leapfrog.jsonl', links)


if __name__ == '__main__':
    project()
