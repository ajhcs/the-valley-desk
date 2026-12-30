-- A study correction changes the display and its search text in one UPDATE.
-- Retire previously cached responses in that very statement, even if the
-- recount is delayed. Do not advance the daily writer's data revision.
ALTER TABLE directory_project_revision ADD COLUMN study_revision TEXT NOT NULL DEFAULT '';

-- A new registration or replacement after collection must also make the
-- staged upsert ineligible, even when the source check dates are equal.
CREATE TRIGGER directory_response_study_projection_insert
AFTER INSERT ON research_listings WHEN NEW.kind='study'
BEGIN
  UPDATE directory_project_revision SET response_revision=lower(hex(randomblob(16))),
    study_revision=lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_study_projection_delete
AFTER DELETE ON research_listings WHEN OLD.kind='study'
BEGIN
  UPDATE directory_project_revision SET response_revision=lower(hex(randomblob(16))),
    study_revision=lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_study_projection_update
AFTER UPDATE OF record, keywords, kind, id ON research_listings
WHEN (NEW.kind='study' OR OLD.kind='study')
  AND (NEW.record IS NOT OLD.record OR NEW.keywords IS NOT OLD.keywords OR NEW.kind IS NOT OLD.kind OR NEW.id IS NOT OLD.id)
BEGIN
  UPDATE directory_project_revision SET response_revision=lower(hex(randomblob(16))),
    study_revision=lower(hex(randomblob(16))) WHERE id=1;
END;

-- Retire pages that could predate the trigger itself.
UPDATE directory_project_revision SET response_revision=lower(hex(randomblob(16))),
  study_revision=lower(hex(randomblob(16))) WHERE id=1;

-- Rollback only after an equivalent invalidation mechanism is in place.
-- DROP TRIGGER directory_response_study_projection_update;
-- DROP TRIGGER directory_response_study_projection_insert;
-- DROP TRIGGER directory_response_study_projection_delete;
-- ALTER TABLE directory_project_revision DROP COLUMN study_revision;
-- UPDATE directory_project_revision SET response_revision=lower(hex(randomblob(16))) WHERE id=1;
