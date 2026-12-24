#!/usr/bin/env python3
"""Builds acs-poverty-by-race-age.csv.gz from the raw folder written by census_acs_fetch.py. Usage: acs-poverty-by-race-age.py RAW_DIR [OUT.csv.gz]"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from census_acs_build import build
from census_acs_lib import RACES
T = ['B17001' + k for k in RACES]
build('acs-poverty-by-race-age', T, sys.argv, levels=('county', 'state', 'nation'), race_of={'B17001' + k: v for k, v in RACES.items()})
