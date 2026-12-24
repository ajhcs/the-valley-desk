#!/usr/bin/env python3
"""Builds acs-age-sex.csv.gz from the raw folder written by census_acs_fetch.py. Usage: acs-age-sex.py RAW_DIR [OUT.csv.gz]"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from census_acs_build import build
from census_acs_lib import RACES
build('acs-age-sex', ['B01001', 'B01002'], sys.argv)
