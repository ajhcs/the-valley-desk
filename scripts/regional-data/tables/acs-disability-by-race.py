#!/usr/bin/env python3
"""Builds acs-disability-by-race.csv.gz from the raw folder written by census_acs_fetch.py. Usage: acs-disability-by-race.py RAW_DIR [OUT.csv.gz]"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from census_acs_build import build
from census_acs_lib import RACES
T = ['B18101' + k for k in RACES]
build('acs-disability-by-race', T, sys.argv, race_of={'B18101' + k: v for k, v in RACES.items()})
