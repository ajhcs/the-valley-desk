PRAGMA foreign_keys=ON;
CREATE TABLE source (
 release_id TEXT PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL,
 notice TEXT NOT NULL, checked_utc TEXT NOT NULL
) STRICT;
CREATE TABLE indicators (
 indicator TEXT PRIMARY KEY, description TEXT NOT NULL, survey_year INTEGER NOT NULL,
 pa_counties INTEGER CHECK(pa_counties BETWEEN 0 AND 5),
 nj_counties INTEGER CHECK(nj_counties BETWEEN 0 AND 4),
 counties_both_forms INTEGER CHECK(counties_both_forms=pa_counties+nj_counties),
 UNIQUE(indicator,survey_year)
) STRICT;
CREATE TABLE county_grid (
 indicator TEXT NOT NULL, form TEXT NOT NULL CHECK(form IN ('CrdPrv','AgeAdjPrv')),
 survey_year INTEGER NOT NULL, county_fips TEXT NOT NULL CHECK(length(county_fips)=5),
 county TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('PA','NJ')), unit TEXT NOT NULL CHECK(unit='%'),
 estimate REAL, low95 REAL, high95 REAL, coverage TEXT NOT NULL,
 measure_id TEXT NOT NULL, release_id TEXT NOT NULL,
 PRIMARY KEY(indicator,form,survey_year,county_fips),
 UNIQUE(measure_id,county_fips,survey_year),
 FOREIGN KEY(indicator,survey_year) REFERENCES indicators(indicator,survey_year),
 FOREIGN KEY(release_id) REFERENCES source(release_id) DEFERRABLE INITIALLY DEFERRED,
 CHECK((coverage='reported' AND estimate IS NOT NULL AND low95 IS NOT NULL AND high95 IS NOT NULL
  AND 0<=low95 AND low95<=estimate AND estimate<=high95 AND high95<=100)
  OR (coverage='unavailable_pa_2023' AND survey_year=2023 AND state='PA'
  AND estimate IS NULL AND low95 IS NULL AND high95 IS NULL))
) STRICT;
CREATE INDEX by_county ON county_grid(county_fips,form,coverage);
CREATE TABLE links (
 measure_id TEXT NOT NULL, county_fips TEXT NOT NULL, survey_year INTEGER NOT NULL,
 native_row TEXT NOT NULL, desk_trace TEXT NOT NULL,
 PRIMARY KEY(measure_id,county_fips,survey_year),
 FOREIGN KEY(measure_id,county_fips,survey_year) REFERENCES county_grid(measure_id,county_fips,survey_year)
) STRICT;
CREATE VIEW observations AS
 SELECT g.*,i.description,l.native_row,l.desk_trace
 FROM county_grid g JOIN indicators i USING(indicator,survey_year)
 JOIN links l USING(measure_id,county_fips,survey_year)
 WHERE g.coverage='reported';
CREATE VIEW comparable AS
 SELECT indicator,survey_year,COUNT(*) AS values_reported
 FROM observations GROUP BY indicator,survey_year
 HAVING COUNT(DISTINCT county_fips)=9 AND COUNT(*)=18;
