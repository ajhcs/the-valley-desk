-- Run from the directory containing places.parquet.
CREATE OR REPLACE VIEW places AS SELECT * FROM read_parquet('places.parquet');
SELECT indicator, survey_year, count(DISTINCT county_fips) AS counties
FROM places WHERE coverage='reported'
GROUP BY indicator, survey_year
HAVING count(DISTINCT county_fips)=9 AND count(*)=18
ORDER BY indicator;

SELECT coverage, count(*) AS combinations, count(estimate) AS values_present
FROM places GROUP BY coverage ORDER BY coverage;

SELECT indicator, survey_year, estimate, low95, high95, coverage
FROM places WHERE county_fips='42017' AND indicator IN ('SLEEP','DIABETES')
AND form='AgeAdjPrv' ORDER BY indicator;
