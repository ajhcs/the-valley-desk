-- Fence the shared six-family comparison on the live CMS source and its records.
CREATE TABLE infection_view_revision (
  id INTEGER PRIMARY KEY CHECK (id=1),
  nonce TEXT NOT NULL CHECK (length(nonce)=64)
);
INSERT INTO infection_view_revision VALUES (1,lower(hex(randomblob(32))));

-- Check the old identity on replacement as well. SQLite may skip implicit
-- delete triggers for OR REPLACE when recursive triggers are off.
CREATE TRIGGER infection_view_record_insert BEFORE INSERT ON commons_records
WHEN (NEW.track='health-measures' AND NEW.source_id='cms-hospital-hai-2026-11' AND NEW.record_type='hospital_infection_measure')
  OR EXISTS (SELECT 1 FROM commons_records WHERE id=NEW.id AND track='health-measures'
    AND source_id='cms-hospital-hai-2026-11' AND record_type='hospital_infection_measure')
BEGIN UPDATE infection_view_revision SET nonce=lower(hex(randomblob(32))) WHERE id=1; END;
CREATE TRIGGER infection_view_record_update BEFORE UPDATE ON commons_records
WHEN (OLD.track='health-measures' AND OLD.source_id='cms-hospital-hai-2026-11' AND OLD.record_type='hospital_infection_measure')
  OR (NEW.track='health-measures' AND NEW.source_id='cms-hospital-hai-2026-11' AND NEW.record_type='hospital_infection_measure')
  OR (OLD.id<>NEW.id AND EXISTS (SELECT 1 FROM commons_records WHERE id=NEW.id AND track='health-measures'
    AND source_id='cms-hospital-hai-2026-11' AND record_type='hospital_infection_measure'))
BEGIN UPDATE infection_view_revision SET nonce=lower(hex(randomblob(32))) WHERE id=1; END;
CREATE TRIGGER infection_view_record_delete BEFORE DELETE ON commons_records
WHEN OLD.track='health-measures' AND OLD.source_id='cms-hospital-hai-2026-11' AND OLD.record_type='hospital_infection_measure'
BEGIN UPDATE infection_view_revision SET nonce=lower(hex(randomblob(32))) WHERE id=1; END;

CREATE TRIGGER infection_view_source_insert BEFORE INSERT ON commons_sources
WHEN NEW.track='health-measures' AND NEW.source_id='cms-hospital-hai-2026-11'
BEGIN UPDATE infection_view_revision SET nonce=lower(hex(randomblob(32))) WHERE id=1; END;
CREATE TRIGGER infection_view_source_update BEFORE UPDATE ON commons_sources
WHEN (OLD.track='health-measures' AND OLD.source_id='cms-hospital-hai-2026-11')
  OR (NEW.track='health-measures' AND NEW.source_id='cms-hospital-hai-2026-11')
BEGIN UPDATE infection_view_revision SET nonce=lower(hex(randomblob(32))) WHERE id=1; END;
CREATE TRIGGER infection_view_source_delete BEFORE DELETE ON commons_sources
WHEN OLD.track='health-measures' AND OLD.source_id='cms-hospital-hai-2026-11'
BEGIN UPDATE infection_view_revision SET nonce=lower(hex(randomblob(32))) WHERE id=1; END;
