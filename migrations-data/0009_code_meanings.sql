-- Code meanings, drug price ratios and their public context (scripts/regional-data/code-meanings).
-- `ops/code_meanings_d1.py` writes every row precomputed; the Worker never aggregates.
--
-- Each table is keyed by the page that reads it, so a request costs about one row read per row it
-- returns: a code is one row, a drug's hospitals one row each, a drug at one hospital one row per
-- payer line (at most about a hundred), a context item one row.
--
-- Loads are generations. The loader inserts a new generation beside the served one, then
-- `code_meaning_release` switches to it in one statement, but only when every table holds the
-- expected row count. The older generation is deleted afterwards. A reader never sees a partial
-- load, and the release revision is the whole cache version: one row read per request.
CREATE TABLE code_meaning_release (
  id INTEGER PRIMARY KEY CHECK (id=1),
  generation INTEGER NOT NULL CHECK (generation>0),
  revision TEXT NOT NULL,
  loaded TEXT NOT NULL,
  about TEXT NOT NULL CHECK (json_valid(about))
);

-- One row per listed code: CPT, HCPCS, MS-DRG or NDC. CPT rows carry the RBCS category, never a descriptor.
CREATE TABLE code_meanings (
  generation INTEGER NOT NULL,
  system TEXT NOT NULL,
  code TEXT NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (generation, system, code)
) WITHOUT ROWID;

-- One row per drug in the drug set, with its regional medians.
CREATE TABLE drug_price_drugs (
  generation INTEGER NOT NULL,
  drug TEXT NOT NULL,
  rank INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (generation, drug)
) WITHOUT ROWID;

-- One row per drug and price file: that hospital's ratios, rolled up by kind and plan type.
CREATE TABLE drug_price_files (
  generation INTEGER NOT NULL,
  drug TEXT NOT NULL,
  file TEXT NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (generation, drug, file)
) WITHOUT ROWID;
CREATE INDEX drug_price_files_file ON drug_price_files(generation, file, drug);

-- One row per payer line: a drug at one hospital for one payer, plan and kind of amount.
CREATE TABLE drug_price_lines (
  generation INTEGER NOT NULL,
  drug TEXT NOT NULL,
  file TEXT NOT NULL,
  seq INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (generation, drug, file, seq)
) WITHOUT ROWID;

-- The context folders, split into items by their natural keys. collection='' and key='' hold a
-- section's description and small fields.
CREATE TABLE code_meaning_context (
  generation INTEGER NOT NULL,
  section TEXT NOT NULL,
  collection TEXT NOT NULL,
  key TEXT NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (generation, section, collection, key)
) WITHOUT ROWID;
