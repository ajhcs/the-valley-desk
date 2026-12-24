#!/usr/bin/env python3
"""Tag pay and bond records whose return covers a whole university (D009).

    python3 mark_filer_scope.py [--check]

Adds `filer_scope` (the text in filer-scope.json) to every record of the healthcare-finance and
hospital-credit-filings waves whose filer EIN has a `record_text` there. Rewrites the files in the same
order; with --check, only reports whether they are already tagged. Nothing filed is changed.
"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
WAVES = HERE.parent / 'waves'
FILES = ('healthcare-finance/records*.jsonl', 'hospital-credit-filings/records*.jsonl')


def main():
    scope = {row['ein']: row['record_text'] for row in json.loads((HERE / 'filer-scope.json').read_text()) if row.get('record_text')}
    stale = tagged = 0
    for pattern in FILES:
        for path in sorted(WAVES.glob(pattern)):
            out, changed = [], False
            for line in path.read_text(encoding='utf-8').splitlines():
                row = json.loads(line)
                fields = row['fields']
                ein = fields.get('ein') or fields.get('filer_ein')
                if ein in scope:
                    tagged += 1
                    if fields.get('filer_scope') != scope[ein]:
                        fields['filer_scope'] = scope[ein]
                        changed = True
                        stale += 1
                    out.append(json.dumps(row, ensure_ascii=False))
                else:
                    out.append(line)
            if changed and '--check' not in sys.argv:
                path.write_text('\n'.join(out) + '\n', encoding='utf-8')
    print(f'{tagged} records tagged, {stale} {"needed" if "--check" in sys.argv else "updated"}')
    if '--check' in sys.argv and stale:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
