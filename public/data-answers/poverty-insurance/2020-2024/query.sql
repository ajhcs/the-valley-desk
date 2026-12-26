-- SQLite. Each row holds one age and income group in one county.
SELECT county, county_fips, uninsured, uninsured_moe90, population, population_moe90,
       share_pct, share_moe90_pp, screen, uninsured_line, population_line
FROM county_groups
WHERE age = '19-64' AND income_line = 2
ORDER BY county_fips;

SELECT income, uninsured, population, share_pct, share_moe90_pp
FROM county_groups WHERE county_fips = '42101' AND age = '19-64' ORDER BY income_line;

-- Published tract counts and margins in Philadelphia. Inspect without ranking.
SELECT GEO_ID, C27016_E006 AS population, C27016_M006 AS population_moe90,
       C27016_E008 AS uninsured, C27016_M008 AS uninsured_moe90
FROM census WHERE geo_type='tract' AND county_fips='42101' ORDER BY GEO_ID;
