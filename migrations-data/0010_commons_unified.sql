-- The unified Commons layer: one card per hospital, price file, county and 340B entity, the aliases
-- that resolve any identifier to that card, and one search index across all of them
-- (`ops/commons_unified_d1.py`). The Worker reads by key and never aggregates, so a request costs
-- about one row read per row it returns.
--
-- Loads are generations, as in 0009: the loader inserts generation N beside the served one,
-- `commons_unified_release` switches to it only when every table holds the expected row count,
-- and the older generation is deleted afterwards. The release revision is the cache version.
CREATE TABLE commons_unified_release (
  id INTEGER PRIMARY KEY CHECK (id=1),
  generation INTEGER NOT NULL CHECK (generation>0),
  revision TEXT NOT NULL,
  loaded TEXT NOT NULL,
  about TEXT NOT NULL CHECK (json_valid(about))
);

-- One card per entity: hospital (facility:<CCN>), price-file (16 hex), county (FIPS),
-- 340b-entity (facility:<CCN> or hrsa-340b:<ID>), and 340b ('' overview, 'dsh').
CREATE TABLE commons_entities (
  generation INTEGER NOT NULL,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (generation, kind, id)
) WITHOUT ROWID;

-- Paged lists under an entity: a hospital's contract pharmacies or records by track, 340B events,
-- and the hospital list itself (kind 'list'). Keys sort in the order the list is read.
CREATE TABLE commons_entity_items (
  generation INTEGER NOT NULL,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  collection TEXT NOT NULL,
  key TEXT NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (generation, kind, id, collection, key)
) WITHOUT ROWID;

-- Any identifier, lower-cased, to the entity it names. One alias may name several entities
-- (an EIN filing for two hospitals); the Worker then answers with the choices.
CREATE TABLE commons_aliases (
  generation INTEGER NOT NULL,
  alias TEXT NOT NULL,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  PRIMARY KEY (generation, alias, kind, id)
) WITHOUT ROWID;

-- Names of hospitals, sites, price files, counties, 340B entities, drugs and measures. Small, so a
-- typical search reads a few rows.
CREATE VIRTUAL TABLE commons_search USING fts5(
  name, terms, generation UNINDEXED, kind UNINDEXED, id UNINDEXED, county_fips UNINDEXED, weight UNINDEXED,
  tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3'
);

-- Public titles of billing codes (never CPT, NUBC, ADA or APR-DRG text). Searched only for kind=code,
-- or when the names above give fewer hits than asked for.
CREATE VIRTUAL TABLE commons_code_search USING fts5(
  name, terms, generation UNINDEXED, kind UNINDEXED, id UNINDEXED, county_fips UNINDEXED, weight UNINDEXED,
  tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3'
);
