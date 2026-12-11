# Evidence collection for hospital price-file labels

This folder covers how public evidence is collected, so that the schedule rules in [SCHEDULE-WORLD.md](../SCHEDULE-WORLD.md) rest on sound inputs. It does this by linking each hospital payer-and-plan label to its contract, product, administration, rate files and dates. Start with [COLLECTION-SPEC.md](COLLECTION-SPEC.md).

| Path | Contents |
| --- | --- |
| [COLLECTION-SPEC.md](COLLECTION-SPEC.md), [REVIEW.md](REVIEW.md) | The spec (draft 3.2) and the record of its reviews. `draft1/`, `draft2/` and `draft3.1/` keep earlier drafts |
| [vocabulary.json](vocabulary.json), [validate.py](validate.py) | Record vocabulary and the work-unit validator |
| [extractors/](extractors/) | Form 5500, registry and membership extractors. [MEMBERSHIP.md](extractors/MEMBERSHIP.md) covers the provider membership scanner (`tic_scan.c`) |
| [engine/](engine/) | The constraint engine for spec §5 ([DESIGN.md](engine/DESIGN.md)) and the membership proofs (`Membership.lean`) |
| [frozen-scanner-v1/](frozen-scanner-v1/) | Byte-identical copies of the code as it was before scanner version 2, so runs made with version 1 still verify |
| [targets.jsonl](targets.jsonl), [WAVE2-BRIEF.md](WAVE2-BRIEF.md) | The labels being resolved, and the wave 2 collection brief |

The evidence corpora, extractor runs and engine replays stay private on BuilderBob, under `/workspace/worktrees/builderbob/thevalleydesk/work/`. They hold source bytes, signed URLs and rate-file payloads, and are never committed. Relative links in these documents that leave this folder (`../evidence-*`, `../ontology-spec-*`, `../extractors-*`) point into that workspace. They don't resolve in the repository.

Tests, run from this folder with a scratch `TMPDIR`. The membership tests need `gcc`.

```bash
python3 -I -B -m unittest discover -s . -p 'test_validate.py'
python3 -I -B -m unittest discover -s engine -p 'test_*.py'
python3 -I -B -m unittest discover -s extractors -p 'test*.py'
```
