"""Shared helpers for the PA and NJ childhood blood lead reviewed tables (standard library only)."""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _resp_common import write, COUNTIES  # noqa: F401

REGION = {'42': ['42017', '42029', '42045', '42091', '42101'], '34': ['34005', '34007', '34015', '34021']}


def load(raw):
    return json.load(open(os.path.join(raw, 'extracted.json')))


def cousub(raw, state):
    """name -> (county_fips, 10-digit GEOID) from the Census 2020 county subdivision code list."""
    out = {}
    for line in open(os.path.join(raw, 'cousub_%s.txt' % state)).read().splitlines()[1:]:
        p = line.split('|')
        out[(p[1] + p[2], p[6])] = p[1] + p[2] + p[4]
    return out
