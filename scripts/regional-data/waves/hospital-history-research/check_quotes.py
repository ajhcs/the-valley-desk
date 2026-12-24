#!/usr/bin/env python3
"""Re-verify every quoted passage against the saved pages.

    python3 -I check_quotes.py PAGES_DIR

PAGES_DIR holds manifest.jsonl (url, status, sha256, path) and the saved pages with their `.txt` text
(WORK/hospital-history/raw). Checks: the page's SHA-256 matches the manifest; the manifest row matches
inputs/page-manifest.jsonl; each quote, whitespace-normalised, occurs character for character in the page text.
Exits 1 on any failure. Standard library only.
"""
import hashlib, json, re, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def norm(t):
    t = t.replace('\u00a0', ' ').replace('\u2019', "'").replace('\u2018', "'").replace('\u201c', '"').replace('\u201d', '"')
    return re.sub(r'\s+', ' ', t).strip()


def main(pages):
    pages = Path(pages)
    man = {}
    for l in open(pages / 'manifest.jsonl'):
        r = json.loads(l)
        if r.get('page') and r.get('status') == '200' and r.get('path'):
            man[r['url']] = r
    repo = {json.loads(l)['url']: json.loads(l) for l in open(HERE / 'inputs' / 'page-manifest.jsonl')}
    cache, bad, checked = {}, [], 0

    def check(where, url, sha, quote):
        nonlocal checked
        if not quote:
            return
        checked += 1
        r = man.get(url)
        if not r:
            bad.append((where, 'no saved page', url)); return
        p = Path(r['path']) if Path(r['path']).is_absolute() else pages.parent / r['path']
        if url not in cache:
            data = p.read_bytes()
            cache[url] = (hashlib.sha256(data).hexdigest(), norm(Path(str(p) + '.txt').read_text(errors='ignore')))
        digest, text = cache[url]
        if digest != r['sha256'] or (sha and sha != digest) or repo.get(url, {}).get('sha256') != digest:
            bad.append((where, 'sha256 mismatch', url))
        if norm(quote) not in text:
            bad.append((where, 'quote not found in saved page', url))

    for name in ('system-statements.jsonl', 'closed-hospitals.jsonl'):
        for line in (HERE / 'inputs' / name).read_text(encoding='utf-8').splitlines():
            r = json.loads(line)
            check(f"{name} {r['ccn']}", r['source_url'], r['source_sha256'], r['quote'])
    print(f'{checked} quotes checked, {len(bad)} failures')
    for b in bad[:30]:
        print(b)
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1]))
