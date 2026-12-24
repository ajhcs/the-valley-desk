#!/usr/bin/env python3
"""Builds sdwa-drinking-water-systems.csv.gz (the same run also writes its sibling table). Usage: sdwa-drinking-water-systems.py RAW_DIR [OUT_DIR]; see sdwa-drinking-water.py."""
import importlib.util, os, sys
spec = importlib.util.spec_from_file_location('sdwa', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'sdwa-drinking-water.py'))
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
mod.main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else os.path.dirname(os.path.abspath(__file__)))
