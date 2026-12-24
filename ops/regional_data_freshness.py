"""Bounded, opt-in checks for reviewed regional data sources."""
from datetime import date, datetime, timezone, timedelta
import json
import re
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler

from daily_d1 import quote

ID = re.compile(r"regional:[a-z0-9]+(?:-[a-z0-9]+)*\Z")
MAX_BYTES = 2_000_000

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def pointer(value, path):
    if not isinstance(path, str) or not path.startswith('/') or len(path) > 256:
        raise ValueError('invalid pointer')
    for part in path[1:].split('/'):
        if re.search(r'~(?![01])', part):
            raise ValueError('invalid pointer')
        key = part.replace('~1', '/').replace('~0', '~')
        value = value[int(key)] if isinstance(value, list) and key.isdigit() else value[key]
    return value


def publisher_date(value, today):
    if isinstance(value, bool):
        raise ValueError('invalid date')
    if isinstance(value, (int, float)):
        result = datetime.fromtimestamp(value, timezone.utc).date()
    elif isinstance(value, str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}(?:T[^\s]+)?', value):
        result = date.fromisoformat(value[:10])
    else:
        raise ValueError('invalid date')
    if result > today or result.year < 1900:
        raise ValueError('invalid date')
    return result.isoformat()


APPROVED_HOSTS = {'data.cdc.gov', 'data.nj.gov', 'gisdata-njdep.opendata.arcgis.com',
                  'mapsdep.nj.gov', 'www.arcgis.com', 'gis.dep.pa.gov',
                  'opendataphilly.org', 'www2.census.gov', 'www.census.gov', 'api.census.gov',
                  'data.pa.gov', 'catalog.dvrpc.org', 'www.countyhealthrankings.org', 'www.pasda.psu.edu'}
# Allow exact reviewed URLs where no broader host or path access is needed.
APPROVED_METADATA_URLS = {
    'https://www.bls.gov/cew/',
    'https://www.fns.usda.gov/summer/sitefinder',
    'https://echo.epa.gov/tools/data-downloads',
    'https://www.waterqualitydata.us/',
    'https://www.nj.gov/health/cd/statistics/flu-stats/archive.shtml',
    'https://www.nj.gov/health/childhood-lead/',
    'https://www.nj.gov/oag/njcares/',
    'https://www.irs.gov/charities-non-profits/form-990-series-downloads',
    'https://data.cms.gov/provider-compliance/cost-reports/hospital-provider-cost-report',
    'https://data.cms.gov/provider-characteristics/medicare-provider-supplier-enrollment/opioid-treatment-program-providers',
    'https://data.cms.gov/sites/default/files/2026-12/f72f45eb-7a3e-4aaa-bfef-c0818f741e9e/OPIOID_TREATMENT_PROGRAM_PROVIDERS_11302026.csv',
    'https://data.cms.gov/sites/default/files/2026-10/46b1f5a0-a9dd-4431-beee-2ee7194b4135/CostReport_2024_Final.csv',
    'https://data.cms.gov/sites/default/files/2026-10/1be4ec08-6d9d-4e05-b871-c4d74fe81089/CostReport_2022_Final.csv',
    'https://data.cms.gov/sites/default/files/2026-10/e48e1326-aeeb-4ad4-acf6-a506871b6d20/CostReport_2023_Final.csv',
    'https://data.cms.gov/provider-data/dataset/77hc-ibv8',
    'https://data.cms.gov/provider-data/dataset/632h-zaca',
    'https://data.cms.gov/provider-data/dataset/xubh-q36u',
    'https://data.cms.gov/provider-data/dataset/dgck-syfz',
    'https://data.cms.gov/provider-data/dataset/23ew-n7w9',
    'https://data.cms.gov/provider-data/sites/default/files/resources/30edc1d0417a34b58affcc2495a02b0a_1792599927/Unplanned_Hospital_Visits-Hospital.csv',
    'https://services.arcgis.com/fLeGjb7u4uXqeF9q/arcgis/rest/services/NeighborhoodFoodRetail/FeatureServer/0?f=json',
    'https://data.hrsa.gov/topics/health-centers/',
    'https://data.hrsa.gov/DataDownload/DD_Files/Health_Center_Service_Delivery_and_LookAlike_Sites.csv',
}
# Reviewed publisher API paths on hosts that serve many organizations or sites. Only these
# path prefixes are approved there, never the whole host.
APPROVED_PREFIXES = (
    'https://services.arcgis.com/fLeGjb7u4uXqeF9q/',  # City of Philadelphia's ArcGIS Online organization
    'https://www.arcgis.com/sharing/rest/content/items/',  # ArcGIS Online item metadata (created dates)
    'https://phl.carto.com/api/v2/sql',  # City of Philadelphia's CARTO SQL API
    'https://arcgis.dvrpc.org/portal/rest/services/',
    'https://mapservices.pasda.psu.edu/server/rest/services/pasda/DepHealth/',
    'https://www.pa.gov/content/dam/copapwp-pagov/en/health/',
    'https://www.pa.gov/agencies/health/',
)
# A publisher's stated cadence with no schedule to hold it to.
UNSCHEDULED = {'as needed'}


def valid_url(url, *, extra_urls=()):
    from urllib.parse import urlsplit
    try:
        parsed = urlsplit(url)
        approved = (parsed.hostname in APPROVED_HOSTS or url in APPROVED_METADATA_URLS or url in extra_urls
                    or any(url.startswith(prefix) for prefix in APPROVED_PREFIXES))
        return (parsed.scheme == 'https' and approved and '..' not in parsed.path
                and parsed.netloc == parsed.hostname and not parsed.fragment
                and len(url) <= 2048 and not any(c in url for c in '\r\n'))
    except (TypeError, ValueError):
        return False


class PublisherChallenge(ValueError):
    """A browser check is not a publisher revision."""

    def __init__(self, code):
        super().__init__('browser challenge')
        self.code = code


def request(url, *, metadata=False, limit=MAX_BYTES, raw=False, extra_urls=(), timeout=20, attempts=3,
            head_fallback=(403, 405, 501), redirect_check=None):
    """Bounded requests with reviewed redirects; no response bodies retained.

    With metadata, GET and return parsed JSON, or the bytes when raw, up to limit bytes.
    """
    import socket
    import ipaddress
    from urllib.parse import urljoin
    if not valid_url(url, extra_urls=extra_urls):
        raise ValueError('unapproved URL')
    original_host = urlsplit(url).hostname
    opener = build_opener(NoRedirect())
    for redirects in range(6):
        host = urlsplit(url).hostname
        try:
            addresses = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
            if not addresses or any(not ipaddress.ip_address(a[4][0]).is_global for a in addresses):
                raise ValueError('nonpublic endpoint')
        except OSError:
            raise ValueError('DNS failure') from None
        for attempt in range(attempts):
            method = 'GET' if metadata else 'HEAD'
            headers = {'User-Agent': 'valley-desk-research/1.0', 'Accept': 'application/json' if metadata and not raw else '*/*'}
            try:
                try:
                    response = opener.open(Request(url, headers=headers, method=method), timeout=timeout)
                except HTTPError as error:
                    if (error.headers or {}).get('cf-mitigated') == 'challenge':
                        raise PublisherChallenge(error.code) from None
                    if not metadata and error.code in head_fallback:
                        headers['Range'] = 'bytes=0-0'
                        response = opener.open(Request(url, headers=headers, method='GET'), timeout=timeout)
                    else:
                        raise
                with response:
                    if response.headers.get('cf-mitigated') == 'challenge':
                        raise PublisherChallenge(response.status)
                    if response.status not in (200, 206):
                        raise ValueError('HTTP failure')
                    if not metadata:
                        return dict(response.headers)
                    body = response.read(limit + 1)
                    if len(body) > limit:
                        raise ValueError('oversize')
                    return body if raw else json.loads(body)
            except HTTPError as error:
                if error.code in (301, 302, 303, 307, 308):
                    target = urljoin(url, error.headers.get('Location', ''))
                    same_host = valid_url(target, extra_urls=extra_urls) and urlsplit(target).hostname == original_host
                    if target == url or not (same_host or (redirect_check and redirect_check(url, target))):
                        raise ValueError('unsafe redirect') from None
                    url = target
                    break
                if error.code not in (429, 500, 502, 503, 504) or attempt + 1 == attempts:
                    failure = ValueError('HTTP failure')
                    failure.code = error.code
                    raise failure from None
                retry = error.headers.get('Retry-After', '') if error.code == 429 else ''
            except (URLError, TimeoutError, OSError):
                if attempt + 1 == attempts:
                    raise ValueError('network failure') from None
            delay = 2 ** attempt
            if locals().get('retry', '').isdigit():
                delay = min(30, max(delay, int(retry)))
            retry = ''
            time.sleep(delay)
        else:
            raise ValueError('network failure')
        # The only break above is a reviewed redirect.
    raise ValueError('redirect limit')


def approved_landing(identifier, record, entry):
    url = record.get('url')
    if not valid_url(url):
        return False
    urls = entry.get('fields', {}).get('url', [])
    if url in urls:
        return True
    # CDC evidence identifies the same view via its reviewed API endpoint.
    match = re.fullmatch(r'https://data\.cdc\.gov/d/([a-z0-9]{4}-[a-z0-9]{4})', url)
    return bool(match and f'https://data.cdc.gov/api/views/{match[1]}.json' in urls
                and identifier == 'regional:cdc-' + match[1])


def metadata_value(locator, fetcher):
    url = locator.get('url')
    if not valid_url(url):
        raise ValueError('invalid locator')
    fmt = locator.get('format')
    if fmt == 'json':
        value = pointer(fetcher(url, metadata=True), locator.get('path'))
        if locator.get('units') == 'milliseconds':
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise ValueError('invalid milliseconds')
            value /= 1000
        elif locator.get('units') not in (None, 'seconds'):
            raise ValueError('invalid units')
        return value
    if fmt == 'http-last-modified':
        from email.utils import parsedate_to_datetime
        value = next((v for k, v in fetcher(url, metadata=False).items() if k.lower() == 'last-modified'), None)
        if not value:
            raise ValueError('missing Last-Modified')
        return parsedate_to_datetime(value).date().isoformat()
    raise ValueError('invalid locator')


def stage(d1, evidence, today, fetcher=request, profiles=None, profile_fetch=None):
    """Return SQL only. Read all loaded listings, including hidden ones.

    With reviewed profile configuration (scripts/regional-data/profiles.json) and the
    profiles table, each listing is also profiled when due. A listing without a reviewed
    freshness locator then takes its publisher update date from its profile.
    """
    import regional_data_profiles
    required = {'regional_data_checks', 'regional_data_removals'}
    present = {r['name'] for r in d1.rows("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('regional_data_checks','regional_data_removals','regional_data_profiles')", 'regional data schema')}
    if not required <= present:
        return ''
    profiled = profiles is not None and 'regional_data_profiles' in present
    prior_profiles = {r['id']: r for r in d1.rows('SELECT id,attempted,checked,publisher_updated FROM regional_data_profiles', 'regional data profiles')} if profiled else {}
    rows = d1.rows("SELECT id,record FROM research_listings WHERE kind='regional-data' ORDER BY id LIMIT 10001", 'regional data inventory')
    if len(rows) > 10000 or any(not ID.fullmatch(r['id']) for r in rows):
        raise ValueError('regional inventory invalid')
    if profiled:
        regional_data_profiles.validate_config(profiles, [r['id'] for r in rows])
    previous = {r['id']: r for r in d1.rows('SELECT id,attempted,checked,publisher_updated,review_reason FROM regional_data_checks', 'regional data checks')}
    removed = {r['id'] for r in d1.rows('SELECT id FROM regional_data_removals', 'regional data removals')}
    sql = []
    cadence_days = {'daily': 1, 'weekly': 7, 'monthly': 31, 'quarterly': 92, 'annually': 366, 'annual': 366, 'yearly': 366}
    for row in rows:
        identifier = row['id']
        if identifier in removed:
            continue
        prior = previous.get(identifier, {})
        if (prior.get('attempted') or '') >= today.isoformat():
            continue
        record = json.loads(row['record'])
        if record.get('id') != identifier:
            raise ValueError('regional inventory identity mismatch')
        entry = evidence.get(identifier, {})
        cadence = record.get('update_cadence')
        threshold = cadence_days.get(cadence.lower().strip()) if isinstance(cadence, str) else None
        scheduled = isinstance(cadence, str) and cadence.lower().strip() not in UNSCHEDULED
        reason, updated, checked = None, prior.get('publisher_updated'), prior.get('checked')
        profile_updated = (prior_profiles.get(identifier) or {}).get('publisher_updated')
        if profiled and regional_data_profiles.due(prior_profiles.get(identifier), today, prior.get('publisher_updated')):
            try:
                profile = regional_data_profiles.harvest(identifier, profiles[identifier], today, fetch=profile_fetch or regional_data_profiles.default_fetch)
                profile_updated = profile['publisher_updated']
                sql.append(regional_data_profiles.success_sql(profile, today))
            except Exception:
                # A failed profile keeps the last good one; source bodies and errors are not retained.
                sql.append(regional_data_profiles.failure_sql(identifier, today))
        try:
            if not approved_landing(identifier, record, entry):
                raise ValueError('unreviewed landing')
            fetcher(record['url'], metadata=False)
            locator = entry.get('freshness')
            if locator is not None:
                if not isinstance(locator, dict):
                    raise ValueError('invalid locator')
                updated = publisher_date(metadata_value(locator, fetcher), today)
            elif profile_updated:
                updated = publisher_date(profile_updated, today)
            elif cadence and scheduled:
                reason = 'publisher update unavailable for stated cadence; review'
            else:
                updated = None
            checked = today.isoformat()
            if cadence and scheduled and threshold is None:
                reason = 'unrecognized stated cadence; review'
            elif updated and threshold is not None and date.fromisoformat(updated) < today - timedelta(days=threshold):
                reason = 'publisher update overdue for stated cadence; review'
        except (ValueError, KeyError, IndexError, TypeError, OverflowError, OSError):
            reason = 'source check failed; review'
            updated, checked = prior.get('publisher_updated'), prior.get('checked')
        values = [identifier, today.isoformat(), checked, updated, reason]
        literals = ','.join('NULL' if value is None else quote(value) for value in values)
        sql.append('INSERT INTO regional_data_checks(id,attempted,checked,publisher_updated,review_reason) VALUES(' + literals + ') ON CONFLICT(id) DO UPDATE SET attempted=excluded.attempted,checked=excluded.checked,publisher_updated=excluded.publisher_updated,review_reason=excluded.review_reason WHERE excluded.attempted > regional_data_checks.attempted;')
    return '\n'.join(sql) + ('\n' if sql else '')

def publication_sql(manifest, dataset_ids, paper_ids):
    """Stage only explicit, individually reviewed exact-name evidence."""
    statements, seen = [], set()
    if not isinstance(manifest, list):
        raise ValueError('invalid publication manifest')
    for item in manifest:
        if set(item) != {'dataset_id', 'paper_id', 'source', 'evidence', 'reviewed'} or item['reviewed'] is not True:
            raise ValueError('unreviewed publication link')
        dataset, paper = item['dataset_id'], item['paper_id']
        source, evidence = item['source'], item['evidence']
        if not isinstance(source, str) or not isinstance(paper, str):
            raise ValueError('invalid publication link')
        url = urlsplit(source)
        if (dataset not in dataset_ids or paper not in paper_ids or not isinstance(dataset, str) or not ID.fullmatch(dataset)
                or not re.fullmatch(r'(?:pmid:[0-9]{1,12}|doi:10\.[0-9]{4,9}/[^\s]{1,180})', paper)
                or url.scheme != 'https' or not url.hostname or url.username or url.password
                or not isinstance(evidence, str) or not evidence.strip() or len(evidence) > 2000
                or (dataset, paper) in seen):
            raise ValueError('invalid publication link')
        seen.add((dataset, paper))
        values = ','.join(quote(v) for v in (dataset, paper, source, evidence))
        statements.append('INSERT INTO regional_data_publications(dataset_id,paper_id,source,evidence) VALUES(' + values + ') ON CONFLICT(dataset_id,paper_id) DO NOTHING;')
    return '\n'.join(statements) + ('\n' if statements else '')


def main():
    import argparse
    from pathlib import Path
    parser = argparse.ArgumentParser(description='Stage reviewed regional publication links; never connects to D1')
    parser.add_argument('--reviewed', type=Path, required=True, help='Private reviewed JSON array')
    parser.add_argument('--datasets', type=Path, required=True, help='JSON array of loaded regional listings')
    parser.add_argument('--papers', type=Path, required=True, help='JSON array of loaded publication listings')
    args = parser.parse_args()
    reviewed = json.loads(args.reviewed.read_text())
    datasets = json.loads(args.datasets.read_text())
    papers = json.loads(args.papers.read_text())
    print(publication_sql(reviewed, {row['id'] for row in datasets}, {row['id'] for row in papers}), end='')


if __name__ == '__main__':
    main()
