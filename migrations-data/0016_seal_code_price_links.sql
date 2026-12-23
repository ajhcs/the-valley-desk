-- Freeze a complete candidate before its contents are read back. The loader
-- never updates data rows. A retained generation must be deliberately unsealed
-- before its data can be removed, and the active generation cannot be unsealed.
CREATE TRIGGER code_price_link_active_build_update
BEFORE UPDATE ON code_price_link_builds
WHEN EXISTS (SELECT 1 FROM code_price_link_release WHERE generation=OLD.generation)
BEGIN SELECT RAISE(ABORT,'the active code price link build is immutable'); END;

CREATE TRIGGER code_price_postings_sealed_insert
BEFORE INSERT ON code_price_postings
WHEN EXISTS (SELECT 1 FROM code_price_link_builds WHERE generation=NEW.generation AND sealed=1)
BEGIN SELECT RAISE(ABORT,'the code price postings build is sealed'); END;

CREATE TRIGGER code_price_postings_sealed_update
BEFORE UPDATE ON code_price_postings
WHEN EXISTS (SELECT 1 FROM code_price_link_builds WHERE generation IN (OLD.generation,NEW.generation) AND sealed=1)
BEGIN SELECT RAISE(ABORT,'the code price postings build is sealed'); END;

CREATE TRIGGER code_price_postings_sealed_delete
BEFORE DELETE ON code_price_postings
WHEN EXISTS (SELECT 1 FROM code_price_link_builds WHERE generation=OLD.generation AND sealed=1)
BEGIN SELECT RAISE(ABORT,'the code price postings build is sealed'); END;

CREATE TRIGGER code_price_files_sealed_insert
BEFORE INSERT ON code_price_files
WHEN EXISTS (SELECT 1 FROM code_price_link_builds WHERE generation=NEW.generation AND sealed=1)
BEGIN SELECT RAISE(ABORT,'the code price files build is sealed'); END;

CREATE TRIGGER code_price_files_sealed_update
BEFORE UPDATE ON code_price_files
WHEN EXISTS (SELECT 1 FROM code_price_link_builds WHERE generation IN (OLD.generation,NEW.generation) AND sealed=1)
BEGIN SELECT RAISE(ABORT,'the code price files build is sealed'); END;

CREATE TRIGGER code_price_files_sealed_delete
BEFORE DELETE ON code_price_files
WHEN EXISTS (SELECT 1 FROM code_price_link_builds WHERE generation=OLD.generation AND sealed=1)
BEGIN SELECT RAISE(ABORT,'the code price files build is sealed'); END;
