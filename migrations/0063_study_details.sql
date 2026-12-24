-- Study detail read only by a study page, and the county each institution has a site in.
CREATE TABLE research_study_details(
 id TEXT PRIMARY KEY,
 record TEXT NOT NULL,
 FOREIGN KEY (id) REFERENCES research_listings(id) ON UPDATE CASCADE ON DELETE CASCADE
) WITHOUT ROWID;

CREATE TABLE research_study_places(
 study_id TEXT NOT NULL,
 county TEXT NOT NULL,
 institution TEXT NOT NULL,
 PRIMARY KEY (study_id, county, institution),
 FOREIGN KEY (study_id) REFERENCES research_listings(id) ON UPDATE CASCADE ON DELETE CASCADE
) WITHOUT ROWID;
CREATE INDEX research_study_places_pair ON research_study_places(county, institution, study_id);
