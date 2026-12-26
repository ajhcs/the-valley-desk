-- Run against places.sqlite. There are two forms per indicator.
SELECT indicator, survey_year, values_reported FROM comparable ORDER BY indicator;

-- Report omissions without converting them to zero.
SELECT state, survey_year, coverage, COUNT(*) AS cells
FROM county_grid GROUP BY state, survey_year, coverage ORDER BY survey_year, state;

-- A number, its two limits and the exact source identifiers for citation.
SELECT county, state, estimate, low95, high95, unit, survey_year, native_row, desk_trace
FROM observations
WHERE indicator='SLEEP' AND form='AgeAdjPrv' AND county_fips='42017';

-- The same county has no 2023 diabetes estimate in this release.
SELECT county, state, estimate, survey_year, coverage
FROM county_grid
WHERE indicator='DIABETES' AND form='AgeAdjPrv' AND county_fips='42017';
