-- Seek each active source's unique subject types without loading record bodies.
CREATE INDEX IF NOT EXISTS commons_records_source_kind
  ON commons_records(track,source_id,subject_type);
