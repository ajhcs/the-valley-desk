"""Read one UTC day of aggregate Cloudflare traffic. No client-level data."""
import argparse
import datetime as dt
import json
import os
import re
import urllib.request


def query(zone, day):
    if not re.fullmatch(r'[0-9a-f]{32}', zone):
        raise ValueError('Expected the Valley Desk zone ID')
    start = day.isoformat() + 'T00:00:00Z'
    end = (day + dt.timedelta(days=1)).isoformat() + 'T00:00:00Z'
    base = f'datetime_geq:"{start}",datetime_lt:"{end}",requestSource:"eyeball"'
    metrics = []
    for key, path in [('site', ''), ('commons', ',clientRequestPath:"/discover/data"'),
                      ('api', ',clientRequestPath_like:"/api/data/v1/%"')]:
        for suffix, agent in [('', ''), ('Bot', ',userAgent_like:"%bot%"')]:
            metrics.append(f'{key}{suffix}:httpRequestsAdaptiveGroups(limit:1,filter:{{{base}{path}{agent}}}){{count}}')
    return 'query {viewer {zones(filter:{zoneTag:"' + zone + '"}){' + ' '.join(metrics) + '}}}'


def summarize(data, day):
    if data.get('errors') or len(data['data']['viewer']['zones']) != 1:
        raise ValueError('Zone analytics unavailable')
    stats = data['data']['viewer']['zones'][0]

    def count(key):
        result = stats[key]
        return 0 if result == [] else result[0]['count']

    return {'utc_date': day.isoformat(), 'metric': 'estimated requests, not visitors',
            'user_agent_like': '%bot%', 'paths': {
                name: {'requests': count(name), 'bot_label': count(name + 'Bot')}
                for name in ('site', 'commons', 'api')}}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('day', type=dt.date.fromisoformat)
    args = parser.parse_args()
    if args.day >= dt.datetime.now(dt.timezone.utc).date():
        parser.error('Choose a completed UTC day')
    request = urllib.request.Request('https://api.cloudflare.com/client/v4/graphql',
        data=json.dumps({'query': query(os.environ['CLOUDFLARE_ZONE_ID'], args.day)}).encode(),
        headers={'Authorization': 'Bearer ' + os.environ['CLOUDFLARE_API_TOKEN'], 'Content-Type': 'application/json'})
    with urllib.request.urlopen(request, timeout=30) as response:
        print(json.dumps(summarize(json.load(response), args.day), indent=2))
