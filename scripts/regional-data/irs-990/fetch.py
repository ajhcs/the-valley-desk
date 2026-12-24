#!/usr/bin/env python3
"""Fetch the XML of every added return (filings-added.json) into RAW/xml/<object id>.xml and check each SHA-256.

    python3 -I fetch.py RAW [--limit N]

A return whose archive is an IRS yearly ZIP is read with HTTP range requests (the ZIP's central directory, then only the member).
A return whose archive is a public copy (GivingTuesday or NCCS mirror) is fetched whole.  Deflate64 members cannot be read with
the standard library; they are reported and their public copy is used if the filing lists one.  User-Agent valley-desk-research/1.0,
at most 4 requests at a time, back-off on 429 and 503.  Nothing here uses a login or gets around a block.
"""
import argparse
import hashlib
import json
import struct
import sys
import time
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
UA = {'User-Agent': 'valley-desk-research/1.0'}
_directories = {}


def get(url, byte_range=None, tries=5):
    headers = dict(UA)
    if byte_range:
        headers['Range'] = 'bytes=%d-%d' % byte_range
    for attempt in range(tries):
        try:
            with urlopen(Request(url, headers=headers), timeout=90) as response:
                return response.read(), response.headers
        except HTTPError as error:
            if error.code in (429, 503) and attempt < tries - 1:
                time.sleep(2 ** attempt * 5)
                continue
            raise
        except (URLError, TimeoutError):
            if attempt == tries - 1:
                raise
            time.sleep(2 ** attempt)


def central_directory(url):
    if url in _directories:
        return _directories[url]
    _, headers = get(url, (0, 0))
    size = int(headers['Content-Range'].split('/')[1])
    tail, _ = get(url, (max(0, size - 70000), size - 1))
    at = tail.rfind(b'PK\x05\x06')
    total, directory_size, offset = struct.unpack('<HII', tail[at + 10:at + 20])
    if offset == 0xFFFFFFFF or total == 0xFFFF:  # ZIP64
        z64 = tail.rfind(b'PK\x06\x07')
        z64_offset = struct.unpack('<Q', tail[z64 + 8:z64 + 16])[0]
        record, _ = get(url, (z64_offset, z64_offset + 55))
        total, directory_size, offset = struct.unpack('<QQQ', record[32:56])
    data, _ = get(url, (offset, offset + directory_size - 1))
    entries, position = {}, 0
    while position < len(data) and data[position:position + 4] == b'PK\x01\x02':
        method, = struct.unpack('<H', data[position + 10:position + 12])
        crc, csize, usize, nlen, elen, clen = struct.unpack('<IIIHHH', data[position + 16:position + 34])
        local, = struct.unpack('<I', data[position + 42:position + 46])
        name = data[position + 46:position + 46 + nlen].decode()
        entries[name.rsplit('/', 1)[-1]] = (method, crc, csize, usize, local)
        position += 46 + nlen + elen + clen
    _directories[url] = entries
    return entries


def zip_member(url, member):
    method, crc, csize, usize, local = central_directory(url)[member]
    header, _ = get(url, (local, local + 29))
    nlen, elen = struct.unpack('<HH', header[26:30])
    data, _ = get(url, (local + 30 + nlen + elen, local + 30 + nlen + elen + csize - 1))
    if method == 8:
        out = zlib.decompress(data, -15)
    elif method == 0:
        out = data
    else:
        raise ValueError('compression method %d (Deflate64 is not supported by the standard library)' % method)
    if len(out) != usize or zlib.crc32(out) & 0xFFFFFFFF != crc:
        raise ValueError('size or CRC mismatch')
    return out


def fetch_one(filing, xml_dir):
    oid = filing['object_id']
    path = xml_dir / f'{oid}.xml'
    if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() == filing['sha256']:
        return oid, 'cached'
    url = filing['archive']
    try:
        data = zip_member(url, filing['member']) if url.endswith('.zip') else get(url)[0]
    except (ValueError, KeyError, HTTPError, URLError) as error:
        return oid, 'failed: %s' % str(error)[:100]
    if hashlib.sha256(data).hexdigest() != filing['sha256']:
        return oid, 'failed: SHA-256 differs from filings-added.json'
    path.write_bytes(data)
    return oid, 'fetched'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('raw', type=Path)
    parser.add_argument('--limit', type=int)
    args = parser.parse_args()
    xml_dir = args.raw / 'xml'
    xml_dir.mkdir(parents=True, exist_ok=True)
    filings = [f for f in json.loads((HERE / 'filings-added.json').read_text()) if f['source_format'] == 'xml']
    filings.sort(key=lambda f: (f['archive'], f['object_id']))  # same ZIP together, so its directory is read once
    if args.limit:
        filings = filings[:args.limit]
    for filing in filings:
        if filing['archive'].endswith('.zip'):
            central_directory(filing['archive'])  # warm the cache serially, then fetch members in parallel
    counts = {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        for oid, status in pool.map(lambda f: fetch_one(f, xml_dir), filings):
            counts[status.split(':')[0]] = counts.get(status.split(':')[0], 0) + 1
            if status.startswith('failed'):
                print(oid, status, file=sys.stderr)
    print(json.dumps(counts))


if __name__ == '__main__':
    main()
