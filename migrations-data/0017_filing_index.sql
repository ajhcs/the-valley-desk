-- The batch filing index may reuse a complete filing check only while the
-- nonce matches. Reads never write. On withdrawal or a relevant catalogue
-- edit the full verification path stays available.
CREATE TABLE filing_index_stamp (id INTEGER PRIMARY KEY CHECK (id=1), nonce TEXT NOT NULL CHECK (length(nonce)=64 AND nonce NOT GLOB '*[^0-9a-f]*'));
CREATE TABLE filing_index_dirty_glossary (generation INTEGER NOT NULL, revision TEXT NOT NULL, PRIMARY KEY (generation,revision)) WITHOUT ROWID;
CREATE TABLE filing_index_ineligible_pair (glossary_generation INTEGER NOT NULL, glossary_revision TEXT NOT NULL, price_generation INTEGER NOT NULL, price_revision TEXT NOT NULL, PRIMARY KEY (glossary_generation,glossary_revision,price_generation,price_revision)) WITHOUT ROWID;
CREATE VIEW filing_index_current_glossary_gap AS SELECT g.generation AS glossary_generation,g.revision AS glossary_revision,l.generation AS price_generation,l.revision AS price_revision FROM code_meaning_release g CROSS JOIN code_price_link_release l WHERE g.id=1 AND l.id=1 AND EXISTS (SELECT 1 FROM code_price_postings p LEFT JOIN code_meanings m ON m.generation=g.generation AND m.system=substr(p.key,1,instr(p.key,':')-1) AND m.code=substr(p.key,instr(p.key,':')+1) WHERE p.generation=l.generation AND m.code IS NULL);

-- The activation path stages a fresh generation. Protect the active sealed
-- build against replacements, including an UPDATE that changes a different
-- build's identity, as well as the existing UPDATE rule in 0016.
CREATE TRIGGER filing_index_protect_active_build BEFORE INSERT ON code_price_link_builds WHEN EXISTS (SELECT 1 FROM code_price_link_release WHERE id=1 AND generation=NEW.generation) BEGIN SELECT RAISE(ABORT,'the active code price link build is immutable'); END;
CREATE TRIGGER filing_index_protect_active_build_target BEFORE UPDATE ON code_price_link_builds WHEN EXISTS (SELECT 1 FROM code_price_link_release WHERE id=1 AND generation=NEW.generation) BEGIN SELECT RAISE(ABORT,'the active code price link build is immutable'); END;
CREATE TRIGGER filing_index_protect_active_build_delete BEFORE DELETE ON code_price_link_builds WHEN EXISTS (SELECT 1 FROM code_price_link_release WHERE id=1 AND generation=OLD.generation) BEGIN SELECT RAISE(ABORT,'the active code price link build is immutable'); END;

-- A price-file directory cache needs a separate revision even if the bulk
-- index is unavailable. Change it in the same transaction as each relevant
-- insert, deletion, edit or withdrawal. Missing authority disables the cache.
CREATE TABLE price_directory_revision (id INTEGER PRIMARY KEY CHECK (id=1), nonce TEXT NOT NULL CHECK (length(nonce)=64));
INSERT INTO price_directory_revision VALUES(1,lower(hex(randomblob(32))));

-- REPLACE can evict a hospital record when another track inserts the same id;
-- detect that case even when SQLite does not fire the implicit DELETE trigger.
CREATE TRIGGER filing_index_records_insert BEFORE INSERT ON commons_records WHEN NEW.track='hospital-prices' OR EXISTS (SELECT 1 FROM commons_records WHERE id=NEW.id AND track='hospital-prices') BEGIN DELETE FROM filing_index_stamp WHERE id=1; UPDATE price_directory_revision SET nonce=lower(hex(randomblob(32))) WHERE id=1; END;
CREATE TRIGGER filing_index_records_update BEFORE UPDATE ON commons_records WHEN OLD.track='hospital-prices' OR NEW.track='hospital-prices' OR EXISTS (SELECT 1 FROM commons_records WHERE id=NEW.id AND track='hospital-prices') BEGIN DELETE FROM filing_index_stamp WHERE id=1; UPDATE price_directory_revision SET nonce=lower(hex(randomblob(32))) WHERE id=1; END;
CREATE TRIGGER filing_index_records_delete BEFORE DELETE ON commons_records WHEN OLD.track='hospital-prices' BEGIN DELETE FROM filing_index_stamp WHERE id=1; UPDATE price_directory_revision SET nonce=lower(hex(randomblob(32))) WHERE id=1; END;
CREATE TRIGGER filing_index_sources_insert BEFORE INSERT ON commons_sources WHEN NEW.track='hospital-prices' BEGIN DELETE FROM filing_index_stamp WHERE id=1; UPDATE price_directory_revision SET nonce=lower(hex(randomblob(32))) WHERE id=1; END;
CREATE TRIGGER filing_index_sources_update BEFORE UPDATE ON commons_sources WHEN OLD.track='hospital-prices' OR NEW.track='hospital-prices' BEGIN DELETE FROM filing_index_stamp WHERE id=1; UPDATE price_directory_revision SET nonce=lower(hex(randomblob(32))) WHERE id=1; END;
CREATE TRIGGER filing_index_sources_delete BEFORE DELETE ON commons_sources WHEN OLD.track='hospital-prices' BEGIN DELETE FROM filing_index_stamp WHERE id=1; UPDATE price_directory_revision SET nonce=lower(hex(randomblob(32))) WHERE id=1; END;

-- Sealed generations are already immutable. Ignore staging and pruning of
-- inactive generations. Publication of a different generation gets a new
-- nonce, which needs a complete positive check before its first reuse.
CREATE TRIGGER filing_index_files_insert BEFORE INSERT ON code_price_files WHEN EXISTS (SELECT 1 FROM code_price_link_release WHERE id=1 AND generation=NEW.generation) BEGIN DELETE FROM filing_index_stamp WHERE id=1; END;
CREATE TRIGGER filing_index_files_update BEFORE UPDATE ON code_price_files WHEN EXISTS (SELECT 1 FROM code_price_link_release WHERE id=1 AND generation IN (OLD.generation,NEW.generation)) BEGIN DELETE FROM filing_index_stamp WHERE id=1; END;
CREATE TRIGGER filing_index_files_delete BEFORE DELETE ON code_price_files WHEN EXISTS (SELECT 1 FROM code_price_link_release WHERE id=1 AND generation=OLD.generation) BEGIN DELETE FROM filing_index_stamp WHERE id=1; END;
CREATE TRIGGER filing_index_postings_insert BEFORE INSERT ON code_price_postings WHEN EXISTS (SELECT 1 FROM code_price_link_release WHERE id=1 AND generation=NEW.generation) BEGIN DELETE FROM filing_index_stamp WHERE id=1; END;
CREATE TRIGGER filing_index_postings_update BEFORE UPDATE ON code_price_postings WHEN EXISTS (SELECT 1 FROM code_price_link_release WHERE id=1 AND generation IN (OLD.generation,NEW.generation)) BEGIN DELETE FROM filing_index_stamp WHERE id=1; END;
CREATE TRIGGER filing_index_postings_delete BEFORE DELETE ON code_price_postings WHEN EXISTS (SELECT 1 FROM code_price_link_release WHERE id=1 AND generation=OLD.generation) BEGIN DELETE FROM filing_index_stamp WHERE id=1; END;
CREATE TRIGGER filing_index_release_insert AFTER INSERT ON code_price_link_release BEGIN INSERT INTO filing_index_stamp VALUES(1,lower(hex(randomblob(32)))) ON CONFLICT(id) DO UPDATE SET nonce=excluded.nonce; INSERT INTO filing_index_ineligible_pair SELECT * FROM filing_index_current_glossary_gap WHERE true ON CONFLICT DO NOTHING; END;
CREATE TRIGGER filing_index_release_update AFTER UPDATE ON code_price_link_release BEGIN INSERT INTO filing_index_stamp VALUES(1,lower(hex(randomblob(32)))) ON CONFLICT(id) DO UPDATE SET nonce=excluded.nonce; INSERT INTO filing_index_ineligible_pair SELECT * FROM filing_index_current_glossary_gap WHERE true ON CONFLICT DO NOTHING; END;
CREATE TRIGGER filing_index_release_delete BEFORE DELETE ON code_price_link_release BEGIN DELETE FROM filing_index_stamp WHERE id=1; END;

-- The glossary loader stages a fresh generation. If any direct write edits a
-- live generation, its old publication review cannot authorize a bulk copy.
CREATE TRIGGER filing_index_glossary_insert BEFORE INSERT ON code_meanings WHEN EXISTS (SELECT 1 FROM code_meaning_release WHERE id=1 AND generation=NEW.generation) BEGIN DELETE FROM filing_index_stamp WHERE id=1; INSERT INTO filing_index_dirty_glossary SELECT generation,revision FROM code_meaning_release WHERE id=1 ON CONFLICT(generation,revision) DO NOTHING; END;
CREATE TRIGGER filing_index_glossary_update BEFORE UPDATE ON code_meanings WHEN EXISTS (SELECT 1 FROM code_meaning_release WHERE id=1 AND generation IN (OLD.generation,NEW.generation)) BEGIN DELETE FROM filing_index_stamp WHERE id=1; INSERT INTO filing_index_dirty_glossary SELECT generation,revision FROM code_meaning_release WHERE id=1 ON CONFLICT(generation,revision) DO NOTHING; END;
CREATE TRIGGER filing_index_glossary_delete BEFORE DELETE ON code_meanings WHEN EXISTS (SELECT 1 FROM code_meaning_release WHERE id=1 AND generation=OLD.generation) BEGIN DELETE FROM filing_index_stamp WHERE id=1; INSERT INTO filing_index_dirty_glossary SELECT generation,revision FROM code_meaning_release WHERE id=1 ON CONFLICT(generation,revision) DO NOTHING; END;
CREATE TRIGGER filing_index_glossary_release_insert AFTER INSERT ON code_meaning_release BEGIN DELETE FROM filing_index_stamp WHERE id=1; INSERT INTO filing_index_ineligible_pair SELECT * FROM filing_index_current_glossary_gap WHERE true ON CONFLICT DO NOTHING; END;
CREATE TRIGGER filing_index_glossary_release_update AFTER UPDATE ON code_meaning_release BEGIN DELETE FROM filing_index_stamp WHERE id=1; INSERT INTO filing_index_ineligible_pair SELECT * FROM filing_index_current_glossary_gap WHERE true ON CONFLICT DO NOTHING; END;
CREATE TRIGGER filing_index_glossary_release_delete BEFORE DELETE ON code_meaning_release BEGIN DELETE FROM filing_index_stamp WHERE id=1; END;

-- Audit any release already active at migration time, ahead of its first reuse.
INSERT INTO filing_index_ineligible_pair SELECT * FROM filing_index_current_glossary_gap;

-- To re-provision after independent validation, use this same upsert with
-- a fresh random nonce. The first subsequent request still verifies all files.
INSERT INTO filing_index_stamp VALUES(1,lower(hex(randomblob(32))));
