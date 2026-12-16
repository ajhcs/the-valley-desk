# Hospital status

Current name, hospital type, Medicare status and Care Compare overall rating for every hospital CCN in the
nine counties, so hospital cards can show today's name, hide closed hospitals and programs by default, and
carry a rating for every hospital CMS rates (not only those with an indexed price file).

| Source | Pin | Gives |
| --- | --- | --- |
| CMS Provider of Services, hospitals and other facilities, Q3 2026 | `cms-pos-hospitals-2026q3` (same bytes as the roster pin) | type (subtype), open or terminated, dates, beds |
| CMS Hospital General Information, 2026-11-12 | `cms-hospital-general-information-2026-11` (shared with `quality`) | current name, hospital type, ownership, emergency services, star rating, measure-group counts |

Rules:
- A hospital is a POS category 01 row whose FIPS county is one of the nine, plus reviewed county decisions
  (Ancora Psychiatric Hospital is in Camden County; CMS files give Atlantic).
- Type comes from the POS subtype; Care Compare's type wins for VA, military, children's and cancer hospitals.
- `closed` means the Medicare agreement is terminated in POS. A closed hospital keeps its row, so history
  pages can name it, but the cards do not show its last rating.
- No telephone numbers or street addresses are written.

Counts (open): 45 acute, 1 cancer (Fox Chase), 4 children's, 16 psychiatric, 6 rehabilitation, 3 long-term care,
2 Veterans Affairs, plus 6 transplant programs.

```
python3 -I build_status.py            # write out/hospital-status.json
python3 -I build_status.py --check    # compare with a fresh build
python3 -B -m unittest test_status.py
```

Not loaded: CMS inpatient psychiatric facility quality measures (IPFQR). data.cms.gov answered 403 to our
client on 2026-12-16, so psychiatric hospitals carry no quality block yet.
