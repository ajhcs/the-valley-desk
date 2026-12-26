// The 29 measures the publisher counts in its 2025 county summaries, in its own two groups. Definitions are the publisher's wording.
// [code, name, better end, unit, decimals, years, source, definition, differs by state]
const P = "%";
const BRFSS = "Behavioral Risk Factor Surveillance System", NCHS = "National Center for Health Statistics", ACS = "American Community Survey, five-year estimates", MMD = "Mapping Medicare Disparities Tool";
export const GROUPS = [
  { id: "health", name: "Health results", m: [
    ["v001", "Years of life lost early", "low", "years per 100,000", 0, "2020 to 2022", NCHS, "Years of potential life lost before age 75 per 100,000 population (age-adjusted)."],
    ["v036", "Poor physical health days", "low", "days a month", 1, "2022", BRFSS, "Average number of physically unhealthy days reported in past 30 days (age-adjusted)."],
    ["v037", "Low birth weight", "low", P, 1, "2017 to 2023", NCHS, "Percentage of live births with low birth weight (< 2,500 grams)."],
    ["v042", "Poor mental health days", "low", "days a month", 1, "2022", BRFSS, "Average number of mentally unhealthy days reported in past 30 days (age-adjusted)."],
    ["v002", "Poor or fair health", "low", P, 1, "2022", BRFSS, "Percentage of adults reporting fair or poor health (age-adjusted)."],
  ] },
  { id: "care", name: "Care and healthy habits", m: [
    ["v155", "Flu vaccinations", "high", P, 0, "2022", MMD, "Percentage of fee-for-service (FFS) Medicare enrollees who had an annual flu vaccination."],
    ["v132", "Places to exercise", "high", P, 1, "2024, 2022 and 2020", "ArcGIS; YMCA; US Census TIGER/Line Shapefiles", "Percentage of population with adequate access to locations for physical activity."],
    ["v133", "Food environment index", "high", "out of 10", 1, "2019 and 2022", "USDA Food Environment Atlas; Map the Meal Gap from Feeding America", "Index of factors that contribute to a healthy food environment, from 0 (worst) to 10 (best).", 1],
    ["v004", "Primary care physicians", "high", "per 100,000", 0, "2021", "Area Health Resource File/American Medical Association", "Primary care physicians per 100,000 residents."],
    ["v062", "Mental health providers", "high", "per 100,000", 0, "2024", "CMS, National Provider Identification", "Mental health providers per 100,000 residents."],
    ["v088", "Dentists", "high", "per 100,000", 0, "2022", "Area Health Resource File/National Provider Identifier Downloadable File", "Dentists per 100,000 residents."],
    ["v005", "Preventable hospital stays", "low", "per 100,000", 0, "2022", MMD, "Rate of hospital stays for ambulatory-care sensitive conditions per 100,000 Medicare enrollees."],
    ["v050", "Mammograms on Medicare", "high", P, 0, "2022", MMD, "Percentage of female Medicare enrollees ages 65-74 who received an annual mammography screening."],
    ["v085", "Uninsured, under 65", "low", P, 1, "2022", "Small Area Health Insurance Estimates", "Percentage of population under age 65 without health insurance."],
  ] },
  { id: "place", name: "Physical surroundings", m: [
    ["v136", "Severe housing problems", "low", P, 1, "2017 to 2021", "Comprehensive Housing Affordability Strategy data", "Percentage of households with at least 1 of 4 housing problems: overcrowding, high housing costs, lack of kitchen facilities, or lack of plumbing facilities."],
    ["v067", "Driving alone to work", "low", P, 1, "2019 to 2023", ACS, "Percentage of the workforce that drives alone to work."],
    ["v137", "Long drives to work", "low", P, 1, "2019 to 2023", ACS, "Among workers who commute in their car alone, the percentage that commute more than 30 minutes."],
    ["v125", "Fine particles in the air", "low", "µg per cubic meter", 1, "2020", "Environmental Public Health Tracking Network", "Average daily density of fine particulate matter in micrograms per cubic meter (PM2.5)."],
    ["v124", "Drinking water violation", "low", "", 0, "2023", "Safe Drinking Water Information System", "Indicator of the presence of health-related drinking water violations. ‘Yes’ indicates the presence of a violation, ‘No’ indicates no violation.", 1],
    ["v166", "Broadband at home", "high", P, 1, "2019 to 2023", ACS, "Percentage of households with broadband internet connection."],
    ["v181", "Library visits", "high", "visits per person", 1, "2022", "Institute of Museum and Library Services", "Library visits per person living within the library service area per year."],
  ] },
  { id: "social", name: "Money, school and safety", m: [
    ["v069", "Some college", "high", P, 1, "2019 to 2023", ACS, "Percentage of adults ages 25-44 with some post-secondary education."],
    ["v168", "Finished high school", "high", P, 1, "2019 to 2023", ACS, "Percentage of adults ages 25 and over with a high school diploma or equivalent."],
    ["v023", "Unemployment", "low", P, 1, "2023", "Bureau of Labor Statistics", "Percentage of population ages 16 and older unemployed but seeking work."],
    ["v044", "Income inequality", "low", "times", 1, "2019 to 2023", ACS, "Ratio of household income at the 80th percentile to income at the 20th percentile."],
    ["v024", "Children in poverty", "low", P, 1, "2023 and 2019 to 2023", "Small Area Income and Poverty Estimates; American Community Survey", "Percentage of people under age 18 in poverty."],
    ["v135", "Injury deaths", "low", "per 100,000", 1, "2018 to 2022", NCHS, "Number of deaths due to injury per 100,000 population."],
    ["v140", "Clubs and associations", "high", "per 10,000", 1, "2022", "County Business Patterns", "Number of membership associations per 10,000 population."],
    ["v171", "Child care cost burden", "low", P, 1, "2024 and 2023", "The Living Wage Institute; Small Area Income and Poverty Estimates", "Child care costs for a household with two children as a percent of median household income."],
  ] },
];
