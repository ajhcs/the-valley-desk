"""Shared helpers for the enrich_* paper-metadata collectors (standard library only).

Every fetcher writes each reply to a raw directory as a gzip file named by its
request, plus one line in manifest.jsonl (url, time, size, sha256, status), so a
rerun skips what is already stored and a build can be replayed without the network.
"""
import gzip
import hashlib
import json
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

USER_AGENT = 'valley-desk-research/1.0'


class Limiter:
    """At most `rate` request starts per second across threads."""

    def __init__(self, rate):
        self.gap = 1.0 / rate
        self.lock = threading.Lock()
        self.next = 0.0

    def wait(self):
        with self.lock:
            now = time.monotonic()
            when = max(now, self.next)
            self.next = when + self.gap
        if when > now:
            time.sleep(when - now)


def http(url, data=None, limiter=None, tries=6, timeout=120, headers=None):
    """Return (status, bytes). Back off on 429/5xx; raise after `tries`."""
    head = {'User-Agent': USER_AGENT, 'Accept-Encoding': 'identity'}
    head.update(headers or {})
    body = urllib.parse.urlencode(data).encode() if isinstance(data, dict) else data
    last = None
    for attempt in range(tries):
        if limiter:
            limiter.wait()
        request = urllib.request.Request(url, data=body, headers=head)
        try:
            with urllib.request.urlopen(request, timeout=timeout) as reply:
                return reply.status, reply.read()
        except urllib.error.HTTPError as exc:
            last = exc
            if exc.code == 404:
                return 404, exc.read()
            if exc.code in (429, 500, 502, 503, 504):
                retry = exc.headers.get('Retry-After')
                time.sleep(int(retry) if retry and retry.isdigit() else min(120, 5 * 2 ** attempt))
                continue
            raise
        except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
            last = exc
            time.sleep(min(120, 5 * 2 ** attempt))
    raise RuntimeError('giving up on %s: %r' % (url, last))


def store(rawdir, name, url, status, payload, lock=None):
    os.makedirs(rawdir, exist_ok=True)
    path = os.path.join(rawdir, name + '.gz')
    tmp = path + '.part'
    with open(tmp, 'wb') as out:
        with gzip.GzipFile(fileobj=out, mode='wb', mtime=0) as gz:
            gz.write(payload)
    os.replace(tmp, path)
    line = json.dumps({'file': name + '.gz', 'url': url, 'status': status, 'bytes': len(payload),
                       'sha256': hashlib.sha256(payload).hexdigest(),
                       'retrieved': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())})
    with (lock or threading.Lock()):
        with open(os.path.join(rawdir, 'manifest.jsonl'), 'a') as manifest:
            manifest.write(line + '\n')


def read_ids(path):
    with open(path, encoding='utf-8') as stream:
        return [json.loads(line) for line in stream]


def chunks(items, size):
    for start in range(0, len(items), size):
        yield start // size, items[start:start + size]


def read_raw(rawdir, name):
    with gzip.open(os.path.join(rawdir, name + '.gz')) as stream:
        return stream.read()
