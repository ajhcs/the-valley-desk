"""Dated 340B registry history for the regional entities, from the daily record kept by ClinX (CC BY 4.0).

usage: python3 -B history.py CLINX_DIR     (CLINX_DIR holds base-2026-11-23.json.gz, base-2026-12-01.json.gz and days/*.delta.json.gz,
                                            downloaded from https://github.com/WillBerchtold/clinx-340b-registry; see sources)
HRSA keeps no earlier exports. ClinX has kept a copy of every daily export since 2026-11-23 (people removed, everything else as
HRSA published it). Their source digest for 2026-12-10 and 2026-12-23 equals the digest of the exports pinned in inputs.json.
Writes records-hrsa-340b-export-history.jsonl (one record per regional or outside-hospital registration whose participation
dates or contracts changed between the dated exports), snapshots.json, and snapshots/regional-20261123.jsonl.gz
(the regional entities of the earliest export, so one dated earlier export is stored in the repository).
"""
import gzip, hashlib, io, json, sys
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
TRACK = 'drug-pricing-340b'
SOURCE = 'hrsa-340b-export-history'
URL = 'https://github.com/WillBerchtold/clinx-340b-registry'
FIELDS = ('participating', 'participating_start_date', 'termination_date', 'termination_reason', 'name')


def focus_ids():
    ids = {}
    for path in [HERE / 'records.jsonl', HERE / 'records-hrsa-340b-outside-hospitals.jsonl']:
        for line in path.open(encoding='utf-8'):
            r = json.loads(line)
            if r['record_type'] == '340b-registration':
                ids[r['fields']['id_340b']] = {'subject_id': r['subject_id'], 'county_fips': r['county_fips'], 'ccn': r['fields'].get('ccn'),
                                               'source_id': r['source_id'], 'name': r['fields']['facility_name_as_reported']}
    return ids


def compact(e):
    return {'state': {k: e.get(k) for k in FIELDS},
            'contracts': {c['contract_id']: (c.get('begin_date'), c.get('termination_date')) for c in e.get('contract_pharmacies') or []}}


def main(folder):
    folder = Path(folder)
    focus = focus_ids()
    base = json.load(gzip.open(folder / 'base-2026-11-23.json.gz'))
    cur = {e['id_340b']: e for e in base['entities']}
    snaps = [{'date': base['taken_on'], 'entities': len(cur), 'source_sha256': base['source_sha256'], 'source_bytes': base['source_bytes'], 'kind': 'full copy'}]
    states = {base['taken_on']: {i: compact(cur[i]) for i in focus if i in cur}}
    earliest = [cur[i] for i in sorted(focus) if i in cur]
    for path in sorted((folder / 'days').glob('*.delta.json.gz')):
        d = json.load(gzip.open(path))
        if d['from_date'] != max(states):
            print('gap before', d['to_date'], 'after', max(states))
        for gone in d['removed']:
            cur.pop(gone, None)
        for e in d['upserts']:
            cur[e['id_340b']] = e
        h = d['head']
        if len(cur) != h['entity_count']:
            raise ValueError(f'{d["to_date"]}: rebuilt {len(cur)} entities, delta head says {h["entity_count"]}')
        snaps.append({'date': d['to_date'], 'entities': h['entity_count'], 'source_sha256': h['source_sha256'], 'source_bytes': h['source_bytes'], 'kind': 'daily change file'})
        states[d['to_date']] = {i: compact(cur[i]) for i in focus if i in cur}
    # check the full copy of 2026-12-01 against the rebuilt day
    check = json.load(gzip.open(folder / 'base-2026-12-01.json.gz'))
    mism = sum(1 for e in check['entities'] if e['id_340b'] in focus and compact(e) != states['2026-12-01'].get(e['id_340b']))
    print('2026-12-01 full copy vs rebuilt focus entities, mismatches:', mism)
    dates = sorted(states)
    recs, changed = [], 0
    for i, meta in sorted(focus.items()):
        seen = [d for d in dates if i in states[d]]
        changes, cchanges = [], []
        for a, b in zip(seen, seen[1:]):
            sa, sb = states[a][i], states[b][i]
            for k in FIELDS:
                if sa['state'][k] != sb['state'][k]:
                    changes.append({'export_date': b, 'previous_export_date': a, 'field': k, 'from': sa['state'][k], 'to': sb['state'][k]})
            for cid in sorted(set(sa['contracts']) | set(sb['contracts'])):
                x, y = sa['contracts'].get(cid), sb['contracts'].get(cid)
                if x == y:
                    continue
                kind = 'added' if x is None else 'removed from the export' if y is None else 'dates changed'
                cchanges.append({'export_date': b, 'contract_id': cid, 'change': kind, 'begin_date': (y or x)[0],
                                 'termination_date_before': x[1] if x else None, 'termination_date_after': y[1] if y else None})
        absent_latest = dates[-1] not in seen
        if not (changes or cchanges or absent_latest or seen[0] != dates[0]):
            continue
        changed += 1
        fields = {'id_340b': i, 'ccn': meta['ccn'], 'facility_name_as_reported': meta['name'],
                  'exports_compared': len(dates), 'first_export_date': dates[0], 'last_export_date': dates[-1],
                  'first_export_with_entity': seen[0] if seen else None, 'last_export_with_entity': seen[-1] if seen else None,
                  'registration_changes': changes, 'contract_changes': cchanges[:60], 'contract_changes_total': len(cchanges),
                  'note': 'Changes between the dated daily exports of 2026-11-23 to 2026-12-23 only. HRSA keeps no earlier exports.'}
        recs.append({'county_fips': meta['county_fips'], 'fields': fields, 'id': f'{TRACK}:registration-history:{i}',
                     'period_end': dates[-1], 'period_start': dates[0], 'record_type': '340b-registration-history', 'source_id': SOURCE,
                     'source_locator': f'ClinX 340B registry history, daily exports {dates[0]} to {dates[-1]}, 340B ID {i}',
                     'source_record_id': i, 'source_url': URL, 'status': 'reported', 'subject_id': meta['subject_id'],
                     'subject_type': 'facility' if meta['subject_id'].startswith('facility:') else 'covered-entity'})
    with open(HERE / f'records-{SOURCE}.jsonl', 'w', encoding='utf-8') as f:
        for r in sorted(recs, key=lambda r: r['id']):
            f.write(json.dumps(r, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n')
    (HERE / 'snapshots.json').write_text(json.dumps({
        'about': 'Dated copies of the HRSA OPAIS covered entity export. HRSA keeps none. The ClinX repository keeps a full copy on 2026-11-23 and 2026-12-01 and a change file for each later day; days 2026-12-02 is missing there.',
        'source': URL, 'licence': 'CC BY 4.0 (data), records themselves are HRSA public records; credit "340B registry history, ClinX, retrieved 2026-12-23, CC BY 4.0."',
        'pinned_hrsa_exports': {'2026-12-10': '9a1aea9e2d021e302fff043c1e367b7d4be249fc976d14cc4881fec6613918aa', '2026-12-23': '16fc8ebae0dd4e271a2d0cc08ea7c4e54c0009c87fa2d701c572c8b0911c8074'},
        'snapshots': snaps}, indent=1) + '\n')
    (HERE / 'snapshots').mkdir(exist_ok=True)
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode='wb', mtime=0) as g:
        for e in earliest:
            e = {k: v for k, v in e.items() if k not in ('shipping_addresses',)}
            g.write((json.dumps(e, sort_keys=True, ensure_ascii=False, separators=(',', ':')) + '\n').encode())
    (HERE / 'snapshots/regional-20261123.jsonl.gz').write_bytes(buf.getvalue())
    print(len(recs), 'history records of', len(focus), 'registrations;', len(snaps), 'snapshots;', len(earliest), 'entities in the stored earlier export')


if __name__ == '__main__':
    main(sys.argv[1])
