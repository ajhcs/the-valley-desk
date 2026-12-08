"""Project the CDC injury and violence dashboard's published counts and rates."""

import calendar
from datetime import datetime
from decimal import Decimal
import re


INTENTS = {
    'All_Homicide': ('homicide', 'Homicide'),
    'All_Suicide': ('suicide', 'Suicide'),
    'Drug_OD': ('drug-overdose', 'Drug overdose'),
    'FA_Deaths': ('firearm-injury', 'Firearm injury'),
    'FA_Homicide': ('firearm-homicide', 'Firearm homicide'),
    'FA_Suicide': ('firearm-suicide', 'Firearm suicide'),
}


def reporting_period(row):
    period = row['period']
    if re.fullmatch(r'20\d{2}', period):
        return period, period
    if period != 'TTM':
        raise ValueError('Unexpected CDC injury reporting period')
    start, end = (datetime.strptime(part, '%B, %Y').date()
                  for part in row['ttm_date_range'].split(' to '))
    end = end.replace(day=calendar.monthrange(end.year, end.month)[1])
    if start > end:
        raise ValueError('CDC injury reporting period ends before it starts')
    return start.isoformat(), end.isoformat()


def series(rows, *, tract_groups, counties):
    """Keep published intervals, suppressions and the source's geographic identity."""
    result, seen = [], set()
    for row in rows:
        if tract_groups:
            tracts = [value.strip() for value in row['name'].split(',')]
            if not all(re.fullmatch(r'\d{11}', value) for value in tracts):
                raise ValueError('Invalid CDC tract group membership')
            members = {value[:5] for value in tracts}
            if len(members) != 1 or not members <= counties:
                continue
            county, = members
        else:
            county = row['geoid']
            if county not in counties:
                continue
        key, label = INTENTS[row['intent']]
        start, end = reporting_period(row)
        identity = row['geoid'], key, start, end
        if identity in seen:
            raise ValueError('Duplicate published CDC injury observation')
        seen.add(identity)
        analysis_day = datetime.fromisoformat(row['data_as_of']).date().isoformat()
        base = dict(geoid=row['geoid'], geography_name=row['name'], county_fips=county,
                    start=start, end=end, analysis_date=f'CDC analysis {analysis_day}')

        count = row['count_sup']
        if count == '1-9':
            value, low, high, status = None, 1, 9, 'Suppressed count'
        elif re.fullmatch(r'\d+', count):
            value, low, high, status = count, None, None, ''
        else:
            raise ValueError('Unexpected CDC injury death count')
        result.append({**base, 'metric': f'{key}-deaths', 'label': f'{label} deaths',
                       'unit': 'deaths', 'source_field': 'count_sup',
                       'value': value, 'low': low, 'high': high, 'status': status})

        modeled = Decimal(row['rate_m'])
        rate = Decimal(row['rate'])
        interval = row.get('rate_m_ci')
        low = high = None
        status = 'Modeled rate' if modeled == 1 else 'Reported rate'
        if rate == -999 and interval == '-999' and modeled == 1:
            value, status = None, 'Suppressed rate'
        elif not rate.is_finite() or rate < 0 or modeled not in (0, 1):
            raise ValueError('Unexpected CDC injury rate')
        else:
            value = row['rate']
            if modeled:
                match = re.fullmatch(r'(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)', interval or '')
                if not match or Decimal(match[1]) > Decimal(match[2]):
                    raise ValueError('Invalid CDC modeled rate interval')
                low, high = match.groups()
        result.append({**base, 'metric': f'{key}-rate', 'label': f'{label} death rate',
                       'unit': 'deaths per 100,000 people', 'source_field': 'rate',
                       'value': value, 'low': low, 'high': high, 'status': status})
    return result
