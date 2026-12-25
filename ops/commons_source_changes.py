"""Compare a Places refresh with its last successful release."""

from collections import Counter
import hashlib
import json

from daily_d1 import quote
from commons_wave_refresh import _write_json


# The old PASDA release predates schema receipts. These are its reviewed required
# fields, so initial comparisons can identify removals of those fields only.
LEGACY_FIELDS = {'regional:pa-hospitals-2025': ['COUNTY', 'ID_NUMBER', 'NAME']}
PASDA_RELEASE_MONTHS = {'DOH Hospitals 202612': '2026-12'}  # PASDA release XML, month precision
SERVICE_LISTS = {
    'regional:pa-hospitals-2025', 'regional:pa-nursing-homes', 'regional:hrsa-health-center-sites',
    'regional:nj-acute-care-facilities', 'regional:nj-naloxone365',
    'regional:philadelphia-free-food-meal-sites', 'regional:cms-opioid-treatment-program-providers-2026-12-01',
    'regional:cms-dialysis-facilities',
}


def detailed(mapping):
    return mapping['kind'] == 'places' and (mapping.get('monitor_source') or mapping['id'] in SERVICE_LISTS)


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def source_metadata(identifier, profile, release_date=None):
    return {
        'fields': {f['name']: f.get('type') for f in profile['fields']},
        'publisher_created': profile.get('publisher_created'),
        'publisher_updated': profile.get('publisher_updated'),
        'release_date': release_date or profile.get('publisher_updated'),
        'publisher_row_count': profile.get('row_count'),
        'regional_row_count': profile.get('regional_row_count'),
        'layer_name': profile.get('layer_name'),
        'publisher_release_month': (PASDA_RELEASE_MONTHS.get(profile.get('layer_name'))
                                    if identifier in LEGACY_FIELDS else None),
    }


def layout(sites):
    items = sorted((row['id'], row['county']) for row in sites)
    return {
        'row_count': len(items),
        'coordinates': sum(row.get('lat') is not None and row.get('lon') is not None for row in sites),
        'county_counts': dict(sorted(Counter(county for _, county in items).items())),
        'ids': [site_id for site_id, _ in items],
    }


def baseline(d1, identifier, prior, saved, *, detailed_ids, site_key=str):
    if not prior:
        return None
    previous = {'row_count': prior['row_count']}
    if detailed_ids:
        rows = d1.rows(f'SELECT id,county_fips AS county,lat,lon FROM places WHERE dataset_id={quote(identifier)}',
                       f'Commons source baseline {identifier}')
        # Read the published IDs by the mapping's current rule, so a publisher's new number
        # format is reported as rewritten IDs and not as every site closing and reopening.
        named = [{**row, 'id': site_key(row['id'])} for row in rows]
        previous = layout(named)
        if rewritten := sum(old['id'] != new['id'] for old, new in zip(rows, named)):
            previous['ids_rewritten'] = rewritten
        if previous['row_count'] != prior['row_count']:
            raise ValueError('Published roster changed while reading its baseline; retry the refresh')
    exact_schema = bool(prior.get('revision') and saved.get('revision') == prior['revision'] and 'fields' in saved)
    # The release-scoped application IDs distinguish the reconciled PASDA roster
    # from the legacy roster when the private baseline has not yet been captured.
    legacy_places = identifier in LEGACY_FIELDS and not any(
        site_id.startswith('pasda:') for site_id in previous.get('ids', []))
    legacy_fields = LEGACY_FIELDS[identifier] if legacy_places else []
    previous.update(
        revision=prior.get('revision'), loaded=prior.get('loaded'),
        release_date=prior.get('source_updated'),
        fields=saved['fields'] if exact_schema else dict.fromkeys(legacy_fields),
        field_basis='last_successful_load' if exact_schema else 'reviewed_legacy_fields' if legacy_fields else 'unknown',
    )
    if exact_schema:
        for key in ('publisher_created', 'publisher_updated', 'publisher_row_count', 'regional_row_count',
                    'layer_name', 'publisher_release_month', 'county_counts', 'measure_ids'):
            if key in saved and key not in previous:
                previous[key] = saved[key]
    return previous


def projection(sites, records, measures, *, detailed_ids):
    if detailed_ids:
        return layout(sites)
    counties = Counter(site['county'] for site in sites if site['county'])
    counties.update(row['geo'][4] for row in records if row['geo'][4])
    return {'row_count': len(sites) + len(records), 'county_counts': dict(sorted(counties.items())),
            'measure_ids': sorted(m['id'] for m in measures)}


def compare(identifier, previous, metadata, projected, *, revision=None, drop_limit):
    """Return a change receipt. None for projected means the candidate failed projection."""
    candidate = {**metadata, **(projected or {})}
    changes, reasons = {}, []
    if previous is not None:
        old_fields, fields = previous['fields'], metadata.get('fields', {})
        if 'fields' in metadata:
            changes['fields_removed'] = sorted(old_fields.keys() - fields.keys())
            changes['fields_added'] = sorted(fields.keys() - old_fields.keys()) if previous['field_basis'] == 'last_successful_load' else None
            changes['field_types_changed'] = sorted(k for k in old_fields.keys() & fields.keys()
                                                   if old_fields[k] and fields[k] and old_fields[k] != fields[k])
            if changes['fields_removed'] or changes['field_types_changed']:
                reasons.append('Publisher removed fields or changed their types. Review the mapping.')
        for key in ('release_date', 'publisher_created', 'publisher_updated', 'publisher_row_count',
                    'regional_row_count', 'layer_name', 'publisher_release_month'):
            old, new = previous.get(key), metadata.get(key)
            if key not in metadata:
                continue
            if old != new and (old is not None or new is not None):
                changes[key] = {'previous': old, 'candidate': new}
            if key in {'release_date', 'publisher_release_month'} and old and (not new or new < old):
                reasons.append('Publisher release date disappeared or moved backward. Verify the source edition.')
            if key == 'regional_row_count' and old and new is not None and new < old * (1 - drop_limit):
                reasons.append('Publisher regional row count fell by more than a quarter. Verify source coverage.')
        if projected is not None:
            count = candidate['row_count']
            changes['row_count_delta'] = count - previous['row_count']
            if count < previous['row_count'] * (1 - drop_limit):
                reasons.append('Published row count would fall by more than a quarter. Verify cohort completeness.')
            if 'ids' in previous:
                old_ids, ids = set(previous['ids']), set(candidate['ids'])
                changes.update(ids_added=sorted(ids - old_ids), ids_removed=sorted(old_ids - ids))
                if 'coordinates' in previous and 'coordinates' in candidate:
                    changes['coordinate_delta'] = candidate['coordinates'] - previous['coordinates']
            if 'measure_ids' in previous:
                old_measures, measures = set(previous['measure_ids']), set(candidate['measure_ids'])
                changes.update(measures_added=sorted(measures - old_measures), measures_removed=sorted(old_measures - measures))
            if 'county_counts' in previous:
                before, after = previous['county_counts'], candidate['county_counts']
                changes['county_count_deltas'] = {key: after.get(key, 0) - before.get(key, 0)
                                                  for key in sorted(before.keys() | after.keys())
                                                  if before.get(key, 0) != after.get(key, 0)}
                changes['counties_removed'] = sorted(before.keys() - after.keys())
            roster_loss = changes.get('ids_removed') or any(n < 0 for n in changes.get('county_count_deltas', {}).values())
            if (changes.get('measures_removed') or changes.get('counties_removed')
                    or (identifier in LEGACY_FIELDS and roster_loss)):
                reasons.append('Published IDs, measures or county coverage would be lost. Reconcile omissions and moves with the publisher.')
        elif (metadata.get('regional_row_count') is not None
              and metadata['regional_row_count'] < previous['row_count']):
            reasons.append('Publisher regional query returned fewer rows than the published roster. Review the source filter.')
    report = {
        'status': ('failed' if projected is None else 'held' if reasons else 'baseline' if previous is None
                   else 'changed' if any(changes.values()) else 'unchanged'),
        'baseline': {k: v for k, v in previous.items() if k != 'ids'} if previous is not None else None,
        'candidate': {k: v for k, v in candidate.items() if k != 'ids'},
        'changes': changes, 'reasons': reasons,
    }
    if reasons and projected and projected['row_count']:
        report['review_token'] = digest([identifier, previous, candidate, revision])
    return report


def revision_guard(identifier, previous):
    # On a concurrent change the existing dataset key or a required column aborts
    # the atomic import before it deletes any rows.
    key = quote(identifier)
    revision = quote(previous['revision'] if previous else '')
    return (f'INSERT INTO datasets(id) SELECT {key} WHERE '
            f"coalesce((SELECT revision FROM datasets WHERE id={key}),'')<>{revision};\n")


def write_reports(out, today, reports):
    _write_json(out / 'source-changes.json', {'version': 1, 'day': today, 'datasets': reports})
    lines = [f'# Commons source checks for {today}', '']
    for identifier, report in reports.items():
        before, after = report['baseline'] or {}, report['candidate']
        delta = report['changes']
        lines += [f'## {identifier}', '',
                  f"Source status **{report['status']}**. Refresh status **{report['refresh_status']}**.", '']
        for label, key in [('List rows', 'row_count'), ('Rows with coordinates', 'coordinates'), ('Publisher regional rows', 'regional_row_count'),
                           ('Publisher release date', 'release_date'), ('Publisher update date', 'publisher_updated'),
                           ('Publisher release month', 'publisher_release_month'), ('Publisher layer', 'layer_name')]:
            old, new = before.get(key), after.get(key)
            if new is not None and old == new:
                lines.append(f'- {label} unchanged at {new}.')
            elif old is not None or new is not None:
                lines.append(f'- {label} changed from {old if old is not None else "unavailable"} '
                             f'to {new if new is not None else "unavailable"}.')
        for key, label in [('fields_removed', 'Removed fields'), ('fields_added', 'Added fields'),
                           ('field_types_changed', 'Changed field types'), ('ids_added', 'Added IDs'),
                           ('ids_removed', 'Removed IDs'), ('counties_removed', 'Counties no longer covered'),
                           ('measures_removed', 'Removed measures')]:
            if delta.get(key):
                lines.append(f'- {label} — {", ".join(delta[key])}.')
        if before.get('ids_rewritten'):
            lines.append(f"- {before['ids_rewritten']} published IDs take a new format for the same sites.")
        for county, change in delta.get('county_count_deltas', {}).items():
            lines.append(f'- County {county} changed by {change:+d} rows.')
        for reason in report['reasons']:
            lines.append(f'- {reason}')
        if report.get('error') and report['status'] != 'held':
            lines.append(f"- Refresh error — {report['error']}")
        if report.get('review_token') and report['status'] == 'held':
            lines.append(f"- Review token `{report['review_token']}`.")
        lines.append('')
    (out / 'source-changes.md').write_text('\n'.join(lines), encoding='utf-8')
