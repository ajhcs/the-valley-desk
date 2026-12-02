"""Collect NJ DOH's public hospital licensing profiles and listed surveys."""
from datetime import date, datetime
from html import unescape
from http.cookiejar import CookieJar
import json
from pathlib import Path
import re
from urllib.parse import urlencode, urljoin
from urllib.request import HTTPCookieProcessor, Request, build_opener

SEARCH = 'https://healthapps.nj.gov/facilities/acSetSearch.aspx?by=name'
LICENSES = 'https://data.nj.gov/resource/mrzk-zrvp.json'
COUNTIES = {'Burlington': '34005', 'Camden': '34007', 'Gloucester': '34015', 'Mercer': '34021'}


def clean(html):
    return ' '.join(unescape(re.sub('<[^>]+>', ' ', html)).split())


def hidden(html):
    return {unescape(k): unescape(v) for k, v in re.findall(r'<input type="hidden" name="([^"]+)"[^>]* value="([^"]*)"', html)}


def span(text, name):
    m = re.search(r'<span id="middleContent_' + name + r'">(.*?)</span>', text, re.S)
    if not m:
        raise ValueError(f'Missing source element {name}')
    return m[1]


def categories(markup, title):
    section = re.search(r'<b>' + re.escape(title) + r'</b>(.*?)(?=<b>|</table>)', markup, re.S)
    if not section:
        return None
    result = {}
    for k, v in re.findall(r'<td align="left">([^<]+)</td>\s*<td align="left">([^<]*)</td>', section[0], re.S):
        key, val = clean(k), clean(v)
        if key in result:
            raise ValueError(f'Duplicate {title} field: {key}')
        result[key] = int(val) if val else None
    if not result:
        raise ValueError(f'Unparsed {title} section')
    return result


def read(opener, url, fields=None):
    body = urlencode(fields).encode() if fields is not None else None
    with opener.open(Request(url, body, headers={'User-Agent': 'valley-desk-research/1.0'}), timeout=30) as response:
        return response.geturl(), response.read().decode('utf-8-sig')


def fetch(cache):
    cache.mkdir(exist_ok=True, parents=True)
    opener = build_opener(HTTPCookieProcessor(CookieJar()))
    _, form = read(opener, SEARCH)
    data = hidden(form)
    choice = re.findall(r'name="([^"]*\$cbType\$\d+)" value="([^"]+)"[^>]*/><label[^>]*>([^<]+)', form)
    hospital_types = {'Comprehensive Rehabilitation Hospital', 'General Acute Care Hospital', 'Psychiatric Hospital', 'Special Hospital'}
    options = {k: v for k, v, label in choice if label in hospital_types}
    if len(options) != len(hospital_types):
        raise ValueError('NJ hospital-type search changed')
    data.update(options)
    data['ctl00$middleContent$btnGetList'] = 'Start Search'
    list_url, listing = read(opener, SEARCH, data)
    blocks = re.split(r'<td align="center" colspan="2" class="header">([^<]+)</td>', listing)
    if not set(COUNTIES).issubset(blocks[1::2]):
        raise ValueError('Incomplete NJ directory result')
    (cache / 'directory.html').write_text(listing)
    registry_query = urlencode({'$select': 'facid,lic,county,licensed_name', '$limit': 5000})
    _, registry = read(opener, LICENSES + '?' + registry_query)
    (cache / 'registry.json').write_text(registry)
    expected = []
    for county, block in zip(blocks[1::2], blocks[2::2]):
        if county not in COUNTIES:
            continue
        links = re.findall(r'<a[^>]*href="javascript:__doPostBack\(&#39;([^&]+)&#39;,&#39;&#39;\)"[^>]*>([^<]+)</a>', block)
        if not links:
            raise ValueError('Empty regional county search')
        for target, label in links:
            params = hidden(listing)
            params.update(__EVENTTARGET=target, __EVENTARGUMENT='')
            _, details = read(opener, list_url, params)
            code = clean(span(details, 'lbfacNum'))
            if not re.fullmatch(r'[A-Za-z0-9-]+', code):
                raise ValueError('Unexpected license identifier')
            if clean(span(details, 'lbName_county')) != unescape(label) + ' ' + county + ' County':
                raise ValueError(f'NJ detail mismatch for {label}')
            survey_href = re.search(r"href='(acSurveyinfo.aspx\?item=[^']+)'", span(details, 'lbSurvey'))
            if not survey_href or survey_href[1].split('=')[-1] != code:
                raise ValueError(f'Unexpected survey link for license {code}')
            _, surveys = read(opener, urljoin(SEARCH, survey_href[1]))
            (cache / f'{code}-profile.html').write_text(details)
            (cache / f'{code}-surveys.html').write_text(surveys)
            expected.append([code, county])
    if len(expected) != len({r[0] for r in expected}):
        raise ValueError('Duplicate NJ license')
    (cache / 'observed-on.txt').write_text(date.today().isoformat() + '\n')
    (cache / 'directory-index.json').write_text(json.dumps(sorted(expected)))


def collect(cache):
    if not (cache / 'directory-index.json').is_file():
        fetch(cache)
    observed = (cache / 'observed-on.txt').read_text().strip()
    rows = []
    registry = json.loads((cache / 'registry.json').read_text())
    if len(registry) >= 5000:
        raise ValueError('Registry result needs pagination')
    for code, county in json.loads((cache / 'directory-index.json').read_text()):
        profile = (cache / f'{code}-profile.html').read_text()
        survey_page = (cache / f'{code}-surveys.html').read_text()
        lic = [r for r in registry if r.get('lic') == code and r.get('county') == county.upper()]
        if len(lic) > 1:
            raise ValueError(f'Ambiguous NJ registry identity {code}')
        facid = lic[0]['facid'] if lic else None
        name = clean(span(profile, 'lbName_county')).removesuffix(' ' + county + ' County')
        survey_url = urljoin(SEARCH, 'acSurveyinfo.aspx?item=' + code)
        base = {'county_fips': COUNTIES[county], 'subject_id': 'nj:' + facid if facid else 'nj-license:' + code,
                'subject_type': 'facility'}
        identity = {'facility_name_as_reported': name, 'nj_facility_id': facid, 'state_license_number': code,
                    'hospital_type_as_reported': clean(span(profile, 'lbType'))}
        if clean(span(survey_page, 'lbFacid')) != code:
            raise ValueError(f'Survey page license mismatch: {code}')
        events = []
        for cells in re.findall(r'<tr[^>]*>\s*(<td>\s*<a href="acSurvey\.aspx[^<]*</a></td>.*?)</tr>', survey_page, re.S):
            parts = re.findall(r'<td[^>]*>(.*?)</td>', cells, re.S)
            anchor = re.fullmatch(r'\s*<a href="(acSurvey\.aspx\?[^"]+)"[^>]*>([^<]+)</a>\s*', parts[0])
            if len(parts) != 3 or not anchor:
                raise ValueError(f'Unrecognized survey row at {code}')
            event_id = clean(anchor[2])
            day = datetime.strptime(clean(parts[1]), '%m/%d/%Y').date().isoformat()
            events.append({**base, 'id': f'hospital-utilization:nj-survey:{code}:{event_id}:{day}',
                           'source_id': 'nj-hospital-license-surveys', 'record_type': 'hospital-license-survey',
                           'period_start': day, 'period_end': day, 'status': 'reported',
                           'source_record_id': code + ':' + event_id, 'source_locator': f'Facility {code}, survey/certified ID {event_id}, {day}',
                           'source_url': survey_url, 'fields': {**identity, 'survey_id': event_id,
                                'survey_type_as_reported': clean(parts[2]), 'publisher_report_link': urljoin(SEARCH, unescape(anchor[1]))}})
        if survey_page.count('href="acSurvey.aspx?') != len(events):
            raise ValueError(f'Skipped NJ survey links at {code}')
        rows.extend(events)
        beds = categories(profile, 'Total Hospital Beds')
        services = categories(profile, 'Services')
        designation = span(profile, 'lbDesignation')
        designations = [clean(item) for item in re.split(r'<br\s*/?>', designation, flags=re.I)[1:] if clean(item)]
        rows.append({**base, 'id': 'hospital-utilization:nj-capacity:' + code, 'source_id': 'nj-licensed-hospital-capacity',
                     'record_type': 'hospital-license-capacity', 'period_start': None, 'period_end': None,
                     'source_record_id': code, 'source_url': SEARCH, 'source_locator': f'{county} County, facility number {code}, {name}',
                     'status': 'reported', 'fields': {**identity, 'street_address_as_reported': clean(span(profile, 'lbAddress')),
                       'observed_on': date.fromisoformat(observed).isoformat(), 'licensed_beds_by_category': beds,
                       'licensed_services_as_reported': services, 'designations_as_reported': designations or None,
                       'survey_index_url': survey_url,
                       'listed_survey_entries': len(events)}})
    return rows
