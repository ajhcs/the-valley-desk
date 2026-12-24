-- Identifiers that tie a regional research institution to hospital pages, price files and tax returns:
-- Medicare number (ccn), state licence (site), price file and tax number (ein). A row is the institution's
-- own identifier, one of a hospital or campus that belongs to it ("member"), or the filer that files for it.
-- Loaded by ops/load-research.py --institution-links from src/content/public-directory-institution-links.json.
CREATE TABLE research_institution_links(
 institution TEXT NOT NULL,
 scheme TEXT NOT NULL,
 value TEXT NOT NULL,
 name TEXT NOT NULL,
 relation TEXT NOT NULL,
 PRIMARY KEY (institution, scheme, value)
) WITHOUT ROWID;
CREATE INDEX research_institution_links_identifier ON research_institution_links(scheme, value, institution);
