-- Reuse the project revision row so the Worker can validate both caches with one lookup.
-- Bulk directory loads stamp the response when their summaries refresh.
ALTER TABLE directory_project_revision ADD COLUMN response_revision TEXT NOT NULL DEFAULT '';
UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;

-- Fresh databases may not have run ops/research-summary.sql yet.
CREATE TABLE IF NOT EXISTS research_summary_kinds(
 scope_field TEXT NOT NULL, scope_value TEXT NOT NULL, kind TEXT NOT NULL, works INTEGER NOT NULL,
 first TEXT, last TEXT, added TEXT, n INTEGER NOT NULL,
 PRIMARY KEY(scope_field,scope_value,kind)) WITHOUT ROWID;

-- Refreshes replace the directory totals and the data marker, including for metadata-only imports.

CREATE TRIGGER directory_response_research_summary_kinds_insert
AFTER INSERT ON research_summary_kinds
WHEN (NEW.scope_field='' AND NEW.scope_value='')
   OR (NEW.scope_field='data' AND NEW.scope_value='' AND NEW.kind='directory')
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_research_summary_kinds_update
AFTER UPDATE ON research_summary_kinds
WHEN ((NEW.scope_field='' AND NEW.scope_value='')
   OR (NEW.scope_field='data' AND NEW.scope_value='' AND NEW.kind='directory'))
   OR ((OLD.scope_field='' AND OLD.scope_value='')
   OR (OLD.scope_field='data' AND OLD.scope_value='' AND OLD.kind='directory'))
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_research_summary_kinds_delete
AFTER DELETE ON research_summary_kinds
WHEN (OLD.scope_field='' AND OLD.scope_value='')
   OR (OLD.scope_field='data' AND OLD.scope_value='' AND OLD.kind='directory')
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

-- Tombstones and visibility switches must invalidate cached responses immediately.

CREATE TRIGGER directory_response_public_directory_removals_insert
AFTER INSERT ON public_directory_removals
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_public_directory_removals_update
AFTER UPDATE OF github_id ON public_directory_removals
WHEN OLD.github_id IS NOT NEW.github_id
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_public_directory_removals_delete
AFTER DELETE ON public_directory_removals
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_publication_removals_insert
AFTER INSERT ON publication_removals
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_publication_removals_update
AFTER UPDATE OF id ON publication_removals
WHEN OLD.id IS NOT NEW.id
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_publication_removals_delete
AFTER DELETE ON publication_removals
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_study_removals_insert
AFTER INSERT ON study_removals
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_study_removals_update
AFTER UPDATE OF id ON study_removals
WHEN OLD.id IS NOT NEW.id
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_study_removals_delete
AFTER DELETE ON study_removals
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_dataset_removals_insert
AFTER INSERT ON dataset_removals
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_dataset_removals_update
AFTER UPDATE OF id ON dataset_removals
WHEN OLD.id IS NOT NEW.id
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_dataset_removals_delete
AFTER DELETE ON dataset_removals
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_regional_data_removals_insert
AFTER INSERT ON regional_data_removals
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_regional_data_removals_update
AFTER UPDATE OF id ON regional_data_removals
WHEN OLD.id IS NOT NEW.id
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_regional_data_removals_delete
AFTER DELETE ON regional_data_removals
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_study_visibility_insert
AFTER INSERT ON study_visibility
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_study_visibility_update
AFTER UPDATE OF enabled ON study_visibility
WHEN OLD.enabled IS NOT NEW.enabled
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_study_visibility_delete
AFTER DELETE ON study_visibility
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_dataset_visibility_insert
AFTER INSERT ON dataset_visibility
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_dataset_visibility_update
AFTER UPDATE OF enabled ON dataset_visibility
WHEN OLD.enabled IS NOT NEW.enabled
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_dataset_visibility_delete
AFTER DELETE ON dataset_visibility
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_regional_data_visibility_insert
AFTER INSERT ON regional_data_visibility
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_regional_data_visibility_update
AFTER UPDATE OF enabled ON regional_data_visibility
WHEN OLD.enabled IS NOT NEW.enabled
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_regional_data_visibility_delete
AFTER DELETE ON regional_data_visibility
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

-- Revisions follow regional data dates and reviewed publication links between full refreshes.

CREATE TRIGGER directory_response_regional_data_checks_insert
AFTER INSERT ON regional_data_checks
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_regional_data_checks_update
AFTER UPDATE OF id, checked, publisher_updated ON regional_data_checks
WHEN OLD.id IS NOT NEW.id OR OLD.checked IS NOT NEW.checked
  OR OLD.publisher_updated IS NOT NEW.publisher_updated
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_regional_data_checks_delete
AFTER DELETE ON regional_data_checks
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_regional_data_profiles_insert
AFTER INSERT ON regional_data_profiles
WHEN NEW.publisher_created IS NOT NULL
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_regional_data_profiles_update
AFTER UPDATE OF publisher_created ON regional_data_profiles
WHEN OLD.publisher_created IS NOT NEW.publisher_created
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_regional_data_profiles_delete
AFTER DELETE ON regional_data_profiles
WHEN OLD.publisher_created IS NOT NULL
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_regional_data_publications_insert
AFTER INSERT ON regional_data_publications
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_regional_data_publications_update
AFTER UPDATE OF dataset_id, paper_id ON regional_data_publications
WHEN OLD.dataset_id IS NOT NEW.dataset_id OR OLD.paper_id IS NOT NEW.paper_id
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;

CREATE TRIGGER directory_response_regional_data_publications_delete
AFTER DELETE ON regional_data_publications
BEGIN
  UPDATE directory_project_revision SET response_revision = lower(hex(randomblob(16))) WHERE id=1;
END;
