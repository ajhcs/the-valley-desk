"""The one reviewed county rule for rows of the CMS Hospital Provider Cost Report.

The Commons observations (`ops/regional_commons.py` with `commons/cms-hospital-cost-report-YYYY.json`),
the healthcare-finance and utilization tracks, the 2024 coverage input and, through the utilization
records, the identity loader all place a report with this function. A reviewed location fills a blank,
"USA" or "U.S.A." county cell, or replaces the exact county it names in `filed_county` (Reading
Hospital is filed under Montgomery but is in Berks). A county outside the nine leaves the region.
"""
from functools import cache
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
sys.path.insert(0, str(REPO / 'ops'))
import regional_commons  # noqa: E402


@cache
def county_spec(year):
    """The county rule of the Commons mapping for one release."""
    mapping = json.loads((REPO / f'scripts/regional-data/commons/cms-hospital-cost-report-{year}.json').read_text())
    spec = mapping['geography']['county']
    if not spec.get('reviewed_locations'):
        raise ValueError(f'{year}: the cost-report mapping has no reviewed location rule')
    return spec


@cache
def _reviewed(file):
    return json.loads((REPO / file).read_text())


def place(year, row):
    """(county FIPS in the region or None, reviewed location entry that decided it or None).

    The county is exactly what the Commons observations use for the same row.
    """
    spec = county_spec(year)
    county = regional_commons.county_fips(spec, row)
    rule = spec['reviewed_locations']
    filed = regional_commons.text(row.get(spec['field']))
    reviewed = regional_commons.reviewed_location(rule, row, filed)
    entry = None
    if reviewed:
        widths = rule.get('widths', {})
        key = '|'.join(regional_commons.text(row.get(f))[:widths[f]] if f in widths else regional_commons.text(row.get(f))
                       for f in rule['key'])
        entry = _reviewed(rule['file'])[key]
        if entry['county_fips'] != reviewed:
            raise ValueError(f'reviewed location {key} disagrees with the Commons rule')
    return county, entry
