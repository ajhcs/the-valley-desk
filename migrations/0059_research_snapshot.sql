-- Only trust counts refreshed under these invalidation rules. The stamp is
-- written in the same statement as the counts. The final visibility marker
-- and whole-directory totals distinguish a completed refresh from a partial one.
DELETE FROM research_summary_kinds WHERE scope_field='snapshot';

CREATE VIEW research_current_snapshot AS
SELECT first AS generation FROM research_summary_kinds
WHERE scope_field='snapshot' AND scope_value='' AND kind='directory' AND length(first)=32
 AND EXISTS (SELECT 1 FROM research_summary_kinds WHERE scope_field='' AND scope_value='')
 AND EXISTS (SELECT 1 FROM research_summary_kinds WHERE scope_field='visibility' AND scope_value='' AND kind='regional-data');

-- The first change deletes one marker. Further bulk edits write no extra rows.
CREATE TRIGGER invalidate_snapshot_research_listings_insert AFTER INSERT ON research_listings
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_research_listings_update AFTER UPDATE ON research_listings
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_research_listings_delete AFTER DELETE ON research_listings
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_research_facets_insert AFTER INSERT ON research_facets
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_research_facets_update AFTER UPDATE ON research_facets
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_research_facets_delete AFTER DELETE ON research_facets
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_public_directory_removals_insert AFTER INSERT ON public_directory_removals
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_public_directory_removals_update AFTER UPDATE ON public_directory_removals
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_public_directory_removals_delete AFTER DELETE ON public_directory_removals
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_publication_removals_insert AFTER INSERT ON publication_removals
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_publication_removals_update AFTER UPDATE ON publication_removals
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_publication_removals_delete AFTER DELETE ON publication_removals
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_study_removals_insert AFTER INSERT ON study_removals
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_study_removals_update AFTER UPDATE ON study_removals
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_study_removals_delete AFTER DELETE ON study_removals
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_dataset_removals_insert AFTER INSERT ON dataset_removals
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_dataset_removals_update AFTER UPDATE ON dataset_removals
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_dataset_removals_delete AFTER DELETE ON dataset_removals
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_regional_data_removals_insert AFTER INSERT ON regional_data_removals
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_regional_data_removals_update AFTER UPDATE ON regional_data_removals
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_regional_data_removals_delete AFTER DELETE ON regional_data_removals
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_study_visibility_insert AFTER INSERT ON study_visibility
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_study_visibility_update AFTER UPDATE ON study_visibility
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_study_visibility_delete AFTER DELETE ON study_visibility
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_dataset_visibility_insert AFTER INSERT ON dataset_visibility
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_dataset_visibility_update AFTER UPDATE ON dataset_visibility
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_dataset_visibility_delete AFTER DELETE ON dataset_visibility
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_regional_data_visibility_insert AFTER INSERT ON regional_data_visibility
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_regional_data_visibility_update AFTER UPDATE ON regional_data_visibility
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_regional_data_visibility_delete AFTER DELETE ON regional_data_visibility
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_counts_update AFTER UPDATE ON research_summary_kinds
WHEN OLD.scope_field='institution'
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER invalidate_snapshot_counts_delete AFTER DELETE ON research_summary_kinds
WHEN OLD.scope_field='institution'
BEGIN
  DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
END;
