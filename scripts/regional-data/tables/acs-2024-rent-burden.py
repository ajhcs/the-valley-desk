#!/usr/bin/env python3
"""Builds acs-2024-rent-burden.csv.gz from the raw folder written by census_acs_fetch.py. Usage: acs-2024-rent-burden.py RAW_DIR [OUT.csv.gz]"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from census_acs_build import build
build('acs-2024-rent-burden', ['B25070'], sys.argv, older=True, oneyear=True)
