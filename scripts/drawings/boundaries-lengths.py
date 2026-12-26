"""Measure the 2020 TIGER/Line tract pairs in the published neighborhood drawing.

Usage from the repo root (no network)
  python3 scripts/drawings/boundaries-lengths.py tl_2020_34_tract.zip tl_2020_42_tract.zip > drawings/boundaries/lengths.json

Alternatively supply the pinned nine-county extract tiger2020.json.gz.
Each GEOID maps to an array of all SHP polygon rings in record order, with each
point in NAD83 longitude, latitude degrees. No clipping, snapping or thinning.
"""
from collections import defaultdict
from hashlib import sha256
from io import BytesIO
from math import cos, fsum, hypot, radians, sin, sqrt
from pathlib import Path
from struct import iter_unpack, unpack_from
from zipfile import ZipFile
import gzip
import json
import sys

# https://www2.census.gov/geo/tiger/TIGER2020/TRACT/tl_2020_{state}_tract.zip
archives = {
    "34": "672ace7e9e405baeb526b1ea3412db19985cb2bf5a2427522141fdeae5fbeaba",
    "42": "04535e1d354370c6c1469468c90ec12df2cd8cc6505ac920cdcd780bda27672c",
}
extract = "bdd10b69c213019cffb7c70be41fd232c35e9e7dc431a65ba4d779b6c5de0c84"


def checked(path, digest):
    data = Path(path).read_bytes()
    if sha256(data).hexdigest() != digest:
        raise ValueError(f"Unrecognized 2020 tract source {path}")
    return data


def state_rings(path, state, ids):
    stem = f"tl_2020_{state}_tract"
    with ZipFile(BytesIO(checked(path, archives[state]))) as source:
        shapes, table = (source.read(stem + ext) for ext in (".shp", ".dbf"))
    count, start, size = unpack_from("<IHH", table, 4)
    column = 1
    for field in range(32, start - 1, 32):
        if table[field:field + 11].rstrip(b"\0") == b"GEOID":
            break
        column += table[field + 16]
    else:
        raise ValueError("Missing GEOID field")
    pos = 100
    for row in range(count):
        start_id = start + row * size + column
        gid = table[start_id:start_id + 11].decode("ascii")
        record, words = unpack_from(">II", shapes, pos)
        at = pos + 8
        pos = at + 2 * words
        if record != row + 1 or unpack_from("<I", shapes, at)[0] != 5:
            raise ValueError("Expected polygon in DBF order")
        if gid in ids:
            parts, points = unpack_from("<II", shapes, at + 36)
            indices = (*unpack_from(f"<{parts}I", shapes, at + 44), points)
            vertices = list(iter_unpack("<dd", shapes[at + 44 + parts * 4:pos]))
            yield gid, [vertices[i:j] for i, j in zip(indices, indices[1:])]


def meters(a, b):
    # Local GRS80 ellipsoid metric at the segment midpoint. The longest shared
    # segment here is 2.17 km or less. Sum in meters before rounding the pair.
    lat = radians((a[1] + b[1]) / 2)
    f = 1 / 298.257222101
    e2 = f * (2 - f)
    scale = 1 - e2 * sin(lat) ** 2
    east = 6378137 / sqrt(scale)
    north = east * (1 - e2) / scale
    return hypot(east * cos(lat) * radians(b[0] - a[0]), north * radians(b[1] - a[1]))


def lengths(shapes):
    edges = {}
    pairs = defaultdict(list)
    for gid, rings in shapes.items():
        for ring in rings:
            if len(ring) < 4 or ring[0] != ring[-1]:
                raise ValueError(f"Invalid ring in {gid}")
            for a, b in zip(ring, ring[1:]):
                # A shared segment appears exactly twice in opposite directions.
                if a == b or (*a, *b) in edges:
                    raise ValueError(f"Degenerate or repeated edge in {gid}")
                edges[(*a, *b)] = gid
                other = edges.get((*b, *a))
                if other:
                    if other == gid:
                        raise ValueError(f"Self-adjacent edge in {gid}")
                    pairs["-".join(sorted((gid, other)))].append(meters(a, b))
    if len(pairs) != 4014:
        raise ValueError("Unexpected number of shared tract lines")
    return {key: round(fsum(parts) * 1000) for key, parts in sorted(pairs.items())}


if __name__ == "__main__":
    near = Path(__file__).resolve().parents[2] / "drawings/boundaries/map/near.json"
    ids = set(json.loads(near.read_text())["ids"])
    if len(sys.argv) == 2:
        shapes = json.loads(gzip.decompress(checked(sys.argv[1], extract)))
    elif len(sys.argv) == 3:
        shapes = {k: v for state, path in zip(archives, sys.argv[1:]) for k, v in state_rings(path, state, ids)}
    else:
        raise ValueError("Supply the NJ and PA archives or the pinned extract")
    if len(ids) != 1449 or ids != shapes.keys():
        raise ValueError("Tract IDs differ from the neighborhood drawing")
    print(json.dumps(lengths(shapes), separators=(",", ":")))
