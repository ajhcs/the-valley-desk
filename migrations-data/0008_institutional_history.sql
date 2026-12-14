-- Reviewed institutional history: what changed at a hospital site, in which stages, where care
-- moved, and which public sources support each date. `ops/commons_history.py` replaces every
-- table here in one import from records whose review decision is "publish"; the Worker only reads.
--
-- Pages and the API read one `history_events` row per event (its `record` carries the published
-- record), and use the narrow tables below only to choose events, so a page costs about one row
-- read per listed event plus its index probes.
--
-- Dates are kept apart. A stage's own dates say when it happened: a point known only to lie within
-- date_low..date_high, or an interval it was ongoing for. `planned_*` is an intended effective date
-- announced in advance; a plan never shows that a stage happened. `knowable_from` is when evidence that
-- the stage happened became public (NULL when no such source is dated).
--
-- Only published records are stored. The review decision is not stored; private review notes (identifiers,
-- reasoning, reviewer and method) are kept outside the repository and never loaded.
CREATE TABLE history_meta (
  id INTEGER PRIMARY KEY CHECK (id=1),
  revision TEXT NOT NULL,
  loaded TEXT NOT NULL,
  event_count INTEGER NOT NULL CHECK (event_count>=0)
);
CREATE TABLE history_events (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('closure','emergency','maternity','inpatient','ownership','network','capacity','name','finance-components','other')),
  change TEXT NOT NULL,
  summary TEXT NOT NULL,
  -- Bounds of the dated stages (YYYY-MM-DD), widened to each stage's precision. NULL when no stage is dated.
  date_low TEXT,
  date_high TEXT,
  -- The earliest date any stage was knowable from public evidence, when the review established one.
  knowable_from TEXT,
  reviewed_date TEXT NOT NULL,
  record TEXT NOT NULL CHECK (json_valid(record))
) WITHOUT ROWID;
CREATE INDEX history_events_date ON history_events(date_low, id);
CREATE INDEX history_events_category ON history_events(category, date_low, id);

CREATE TABLE history_event_counties (
  county_fips TEXT NOT NULL,
  event_id TEXT NOT NULL,
  PRIMARY KEY (county_fips, event_id)
) WITHOUT ROWID;

CREATE TABLE history_event_sites (
  event_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  site_id TEXT,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('affected','receiving','predecessor','successor','context')),
  roster_match INTEGER NOT NULL CHECK (roster_match IN (0,1)),
  PRIMARY KEY (event_id, position)
) WITHOUT ROWID;
CREATE INDEX history_event_sites_site ON history_event_sites(site_id, event_id, role);

CREATE TABLE history_stages (
  event_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN ('announcement','service_change','last_patient','provider_termination','property_sale','contract_succession','reinstatement','name_change','other')),
  service TEXT NOT NULL CHECK (service IN ('emergency','inpatient','maternity','outpatient','all','other')),
  site_id TEXT,
  -- point: happened once, on a day within date_low..date_high. interval: ongoing from date_low to date_high.
  date_kind TEXT NOT NULL CHECK (date_kind IN ('point','interval')),
  -- As reviewed (YYYY, YYYY-MM or YYYY-MM-DD) with its precision, and widened search bounds.
  date_start TEXT,
  date_end TEXT,
  precision TEXT NOT NULL CHECK (precision IN ('day','month','year')),
  date_low TEXT,
  date_high TEXT,
  -- The first day by which the stage had certainly happened (a point: date_high) or begun (an interval).
  began_by TEXT,
  -- When evidence that the stage happened became public. Never a plan's date.
  knowable_from TEXT CHECK (knowable_from IS NULL OR date_low IS NULL OR knowable_from>=date_low),
  -- The intended effective date announced in advance, widened to its precision, and when that plan was public.
  planned_low TEXT,
  planned_high TEXT,
  planned_knowable_from TEXT,
  status TEXT NOT NULL CHECK (status IN ('confirmed','reported','disputed')),
  source_ids TEXT NOT NULL CHECK (json_valid(source_ids)),
  note TEXT,
  PRIMARY KEY (event_id, position),
  CHECK ((date_low IS NULL) = (date_high IS NULL)),
  CHECK ((planned_low IS NULL) = (planned_high IS NULL))
) WITHOUT ROWID;
CREATE INDEX history_stages_service ON history_stages(service, date_low, date_high, event_id);
CREATE INDEX history_stages_date ON history_stages(date_low, date_high, event_id);
CREATE INDEX history_stages_site ON history_stages(site_id, event_id);

CREATE TABLE history_organizations (
  event_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','operator','acquirer','seller','payer','regulator')),
  ein TEXT,
  ccn TEXT,
  PRIMARY KEY (event_id, position)
) WITHOUT ROWID;
CREATE INDEX history_organizations_ein ON history_organizations(ein, event_id) WHERE ein IS NOT NULL;
CREATE INDEX history_organizations_ccn ON history_organizations(ccn, event_id) WHERE ccn IS NOT NULL;

CREATE TABLE history_sources (
  event_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  publisher TEXT NOT NULL,
  url TEXT NOT NULL,
  published TEXT,
  locator TEXT NOT NULL DEFAULT '',
  access TEXT NOT NULL CHECK (access IN ('open','link-only')),
  retrieved TEXT,
  PRIMARY KEY (event_id, source_id)
) WITHOUT ROWID;

CREATE TABLE history_competing_evidence (
  event_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  claim TEXT NOT NULL,
  source_ids TEXT NOT NULL CHECK (json_valid(source_ids)),
  resolution TEXT NOT NULL,
  PRIMARY KEY (event_id, position)
) WITHOUT ROWID;

-- A "site_relationship" only names the hospital (for example a study site); a "finding" is research
-- about the change itself. The two are never merged.
CREATE TABLE history_research_links (
  event_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('site_relationship','finding')),
  ref TEXT NOT NULL,
  note TEXT,
  PRIMARY KEY (event_id, position)
) WITHOUT ROWID;
CREATE INDEX history_research_links_ref ON history_research_links(ref, event_id);
