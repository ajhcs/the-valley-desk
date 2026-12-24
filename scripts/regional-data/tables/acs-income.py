#!/usr/bin/env python3
"""Builds acs-income.csv.gz from the raw folder written by census_acs_fetch.py. Usage: acs-income.py RAW_DIR [OUT.csv.gz]"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from census_acs_build import build
from census_acs_lib import RACES
build('acs-income', ['B19001', 'B19013', 'B19301'], sys.argv)
