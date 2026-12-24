# Superseded

Inspira Medical Center Mullica Hill (310069, Gloucester County 34015) and Ancora Psychiatric Hospital (314005) were filed here because CMS's mailing county is Salem and Atlantic. `waves/hospital-quality` now takes the county from the reviewed hospital roster (and keeps CMS's county in `county_as_reported`), so this track is empty. After the new rows load, hide the old ones: `UPDATE commons_sources SET active=0 WHERE track='hospital-quality-linked'`.
