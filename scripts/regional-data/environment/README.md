# Environment lane builders (2026-12-23)

One-off and repeatable builders for the water and energy data. Raw files are listed with URL, size and SHA-256 in the lane's `raw/manifest.jsonl`.

| Script | What it does | Needs |
|---|---|---|
| `build_pa_ir_geometry.py` | Centre points, lengths, acres and compact map files for the Pennsylvania stream and lake layers | standard library |
| `build_pa_sample_flags.py` | Date and position marks for Pennsylvania DEP water samples | pyshp, shapely, pyproj |
| `../tables/sdwa-drinking-water.py`, `wqp-water-quality-results.py` | The reviewed tables | standard library |

`sidecars/` holds two small files that the loader joins to the state's live rows (`sidecar` in the Commons mappings).
