#!/usr/bin/env python3
"""Builds acs-poverty-by-race.csv.gz from the raw folder written by census_acs_fetch.py. Usage: acs-poverty-by-race.py RAW_DIR [OUT.csv.gz]"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from census_acs_build import build
from census_acs_lib import RACES
T = ['B17001' + k for k in RACES]
# Tract tables would pass 400,000 rows with all 59 lines for nine groups: keep the lines a reader uses (total, below
# poverty, at or above poverty); the age-by-sex detail is in acs-poverty-by-race-age for counties, states and the nation.
build('acs-poverty-by-race', T, sys.argv, lines={t: [1, 2, 31] for t in T}, race_of={'B17001' + k: v for k, v in RACES.items()})
