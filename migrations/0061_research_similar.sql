-- Each record's 24 best matches for "similar research", worked out on BuilderBob by
-- ops/similar_lists.py. Ranking them live is a full-text search on every record page.
-- A page uses a stored list only while `ready` is 1 and `words` matches the record it is showing,
-- and ranks live in every other case, so the tables may be missing, empty or half loaded.
CREATE TABLE research_similar(
 listing INTEGER PRIMARY KEY,               -- research_listings.rowid
 words TEXT NOT NULL,                       -- similarKey() of the words the list was ranked on
 best TEXT NOT NULL CHECK(json_valid(best)) -- research_listings rowids, best first
);
-- The load in progress or in use. Each load takes the row over with its own token and can write
-- only while it holds it.
CREATE TABLE research_similar_state(
 id INTEGER PRIMARY KEY CHECK(id=1), token TEXT NOT NULL, ready INTEGER NOT NULL DEFAULT 0);

-- One new or changed text moves every score a little, so the first text change switches all lists
-- off. Later changes in the same import find no row and write nothing. Removals and visibility
-- switches don't change the search index. research_visible hides those records on the next read.
CREATE TRIGGER research_similar_insert AFTER INSERT ON research_listings BEGIN
 DELETE FROM research_similar_state;
END;
CREATE TRIGGER research_similar_update AFTER UPDATE OF title,keywords ON research_listings
WHEN old.title IS NOT new.title OR old.keywords IS NOT new.keywords BEGIN
 DELETE FROM research_similar_state;
END;
CREATE TRIGGER research_similar_delete AFTER DELETE ON research_listings BEGIN
 DELETE FROM research_similar_state;
 DELETE FROM research_similar WHERE listing=old.rowid;
END;
