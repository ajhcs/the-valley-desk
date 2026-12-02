"""Collect public quarterly staffing reports through NJ DOH's hospital selector."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from html import unescape
from html.parser import HTMLParser
from http.cookiejar import CookieJar
import json
import re
from urllib.parse import urlencode
from urllib.request import build_opener, HTTPCookieProcessor, Request, urlopen

from pa_reports import slug

SOURCE = 'nj-hospital-quarterly-staffing'
SELECTOR = 'https://healthapps.nj.gov/nursestaffing/quarterly.aspx'
LICENSES = 'https://data.nj.gov/resource/mrzk-zrvp.json'
REGION = {'BURLINGTON': '34005', 'CAMDEN': '34007', 'GLOUCESTER': '34015', 'MERCER': '34021'}
FIRST, LAST = date(2025, 1, 1), date(2026, 9, 30)
QUARTER = re.compile(r'Staffing for Quarter Ending (\w+ \d+, \d{4})')
UNIT = re.compile(r'<td\b[^>]*class="black11bold"[^>]*>(.*?)</td>', re.S)
CELLS = re.compile(r'<td\b[^>]*>\s*(.*?)\s*</td>', re.S)


def plain(value):
    return ' '.join(unescape(re.sub(r'<[^>]+>', ' ', value)).split())


class HospitalSelector(HTMLParser):
    def __init__(self):
        super().__init__()
        self.hidden = {}
        self.options = {}
        self.in_selector = False
        self.option = None

    def handle_starttag(self, tag, attributes):
        a = dict(attributes)
        if tag == 'input' and a.get('type') == 'hidden':
            self.hidden[a['name']] = a['value']
        if tag == 'select':
            self.in_selector = a.get('id') == 'middleContent_ddlHospitals'
        if self.in_selector and tag == 'option':
            self.option = a.get('value')

    def handle_data(self, data):
        if self.option and self.option != '0':
            self.options[self.option] = self.options.get(self.option, '') + data

    def handle_endtag(self, tag):
        if tag == 'option':
            self.option = None
        if tag == 'select':
            self.in_selector = False


def selector(html):
    form = HospitalSelector()
    form.feed(html)
    if '__VIEWSTATE' not in form.hidden or not form.options:
        raise ValueError('NJ hospital selection form changed')
    return form


def get_report(code, cache):
    path = cache / f'nj-{code}.html'
    if not path.exists():
        browser = build_opener(HTTPCookieProcessor(CookieJar()))
        with browser.open(SELECTOR, timeout=45) as page:
            form = selector(page.read().decode())
        if code not in form.options:
            raise ValueError('Unknown NJ hospital option ' + code)
        post = {**form.hidden, 'ctl00$middleContent$ddlHospitals': code,
                'ctl00$middleContent$Go.x': '10', 'ctl00$middleContent$Go.y': '8'}
        request = Request(SELECTOR, data=urlencode(post).encode(), headers={'Referer': SELECTOR})
        with browser.open(request, timeout=60) as response:
            raw = response.read()
        if f'profile.aspx?num={code}'.encode() not in raw:
            raise ValueError('Unexpected NJ hospital report for ' + code)
        path.write_bytes(raw)
    html = path.read_text()
    if f'profile.aspx?num={code}' not in html:
        raise ValueError('Cached report hospital mismatch')
    return html


def numeric(text):
    if text in ('', 'N/A', 'N/A*', '-'):
        return None
    return float(text.replace(',', ''))


def quarter_units(section):
    groups = list(UNIT.finditer(section))
    notes = [plain(t) for t in re.findall(r'<td\b[^>]*class="black10italic"[^>]*>(.*?)</td>', section, re.S)]
    for idx, unit in enumerate(groups):
        title = plain(unit[1])
        name, _, patients = title.partition('Number of Patients:')
        name = name.strip()
        body = section[unit.end():groups[idx+1].start() if idx + 1 < len(groups) else len(section)]
        rows = re.findall(r'<tr class="black11">(.*?)</tr>', body, re.S)
        values = {}
        quantity = None
        for r in rows:
            cells = [plain(cell) for cell in CELLS.findall(r)]
            if cells[0] == 'Staff Type':
                quantity = {'Number of Patients per Staff': 'average_daily_patients_per_staff',
                            'Daily Staff': 'average_daily_staff'}[cells[1]]
            else:
                if len(cells) != 4 or cells[0] or cells[2] or not cells[1] or cells[1] in values:
                    raise ValueError(f'Unrecognized NJ staff row in {name}: {cells}')
                values[cells[1]] = numeric(cells[3])
        explanation = plain(re.search(r'<td\b[^>]*class="black11"[^>]*>(.*?)</td>', body, re.S)[1])
        if not values and not explanation:
            raise ValueError('Unrecognized empty NJ unit ' + name)
        fields = {'measure_label': name}
        if quantity:
            fields[quantity] = values
        if patients:
            fields['average_daily_patients'] = numeric(patients.strip())
        if explanation:
            fields['unit_note'] = explanation
        if notes and ('obstetr' in name.lower() or '*' in name):
            fields['quarter_notes'] = notes
        yield fields, 'reported' if any(v is not None for v in values.values()) or fields.get('average_daily_patients') is not None else 'unavailable'


def collect(cache):
    menu_path, license_path = cache / 'nj-menu.html', cache / 'nj-licenses.json'
    if not menu_path.exists():
        with urlopen(SELECTOR, timeout=45) as page:
            menu_path.write_bytes(page.read())
    options = selector(menu_path.read_text()).options
    if not license_path.exists():
        # Use the same state license inventory as the Commons facility directory.
        query = urlencode({'$select': 'lic,facid,licensed_name,county', '$limit': 5000})
        with urlopen(LICENSES + '?' + query, timeout=55) as res:
            license_path.write_bytes(res.read())
    directory = json.loads(license_path.read_bytes())
    if len(directory) >= 5000:
        raise ValueError('Incomplete NJ license directory page')
    hospitals = {}
    for facility in directory:
        code = facility.get('lic')
        if code in options:
            if code in hospitals:
                raise ValueError(f'Ambiguous NJ license {code}')
            hospitals[code] = facility
    missing = set(options) - set(hospitals)
    if missing:
        raise ValueError(f'Unresolved NJ counties for hospital codes {sorted(missing)}')
    local = sorted(code for code, lic in hospitals.items() if lic['county'] in REGION)
    with ThreadPoolExecutor(max_workers=3) as pool:
        reports = pool.map(lambda code: get_report(code, cache), local)
        for code, html in zip(local, reports):
            lic = hospitals[code]
            name = options[code].strip()
            quarters = list(QUARTER.finditer(html))
            if not quarters:
                raise ValueError('No quarters found for NJ license ' + code)
            for i, quarter in enumerate(quarters):
                end = datetime.strptime(quarter[1], '%B %d, %Y').date()
                if not FIRST <= end <= LAST:
                    continue
                if (end.month, end.day) not in ((3,31), (6,30), (9,30), (12,31)):
                    raise ValueError('Unexpected quarter: ' + quarter[1])
                start = end.replace(month=end.month - 2, day=1)
                section = html[quarter.end():quarters[i+1].start() if i+1 < len(quarters) else len(html)]
                units = list(quarter_units(section))
                if not units:
                    raise ValueError(f'No NJ unit details in {code} {end}')
                for unit, status in units:
                    label = unit['measure_label']
                    yield {'id': f'hospital-capacity:nj:{code}:{end}:{slug(label)}', 'source_id': SOURCE,
                           'subject_id': 'nj-hospital-license:' + code, 'subject_type': 'licensed-facility',
                           'record_type': 'quarterly-hospital-staffing', 'period_start': start.isoformat(),
                           'period_end': end.isoformat(), 'county_fips': REGION[lic['county']], 'status': status,
                           'source_record_id': f'{code}/{end}/{label}', 'source_url': SELECTOR,
                           'source_locator': f'Select {name} (license {code}), quarter ending {end}, {label}',
                           'fields': {'facility_name_as_reported': name, 'nj_license_number': code,
                                      'nj_facility_id': lic['facid'], 'county_as_licensed': lic['county'], **unit}}
