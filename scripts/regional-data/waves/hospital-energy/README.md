# Hospital energy

Run `python3 -B collect.py > candidate.jsonl` and compare the candidate with `records.jsonl` before replacing the snapshot. Both publishers use the Commons review refresh policy.

## Philadelphia benchmark filings

The city releases calendar-year building-owner submissions. This projection includes all 309 rows classified under the general medical/surgical hospital or specialty hospital categories from 2013 through 2024. These rows contain 51 distinct Portfolio Manager property IDs. A property may contain multiple buildings. Annual ArcGIS object IDs distinguish two 2024 Torresdale filings that share a Portfolio Manager ID and address and give different figures for floor area and emissions. Their `submissions_for_property_in_year` is 2. Keep the original row identifier when quoting either submission. Scores and property classifications follow the published records.

The older releases use several names and placeholders for the same measure. The projection retains zero, maps absent values to null, and keeps the city's reported notes. The truncated 2013 electricity field does not state a unit, so the comparable electricity series begins in 2014. The 2018 assessor square footage has its own field. The city's property floor area including parking is a separate series. [Annual releases and city license](https://opendataphilly.org/datasets/large-building-energy-benchmarking-data/)

## EPA certifications

The EPA's national export filters by its general medical and surgical hospital property type. Seven regional EPA property IDs received 30 certifications between 2002 and 2025. Each annual score belongs to the property address and certification year. The source ID and address roster in `collect.py` covers every Pennsylvania and New Jersey entry in the reviewed export. A new or changed address triggers geographic review. Exact regional addresses link to the Census county lookup, with an additional VA street-address reference for the Philadelphia VA Medical Center. [EPA registry](https://www.energystar.gov/buildings/certified_buildings_and_plants)

Philadelphia supplies consumption observations for Philadelphia County. EPA certification records cover Philadelphia and Delaware counties. New Jersey operates a statewide benchmarking program. Its board order addresses public reporting on page 37. A public property-level hospital consumption extract for the other eight regional counties remains unverified. [New Jersey program](https://cleanenergy.nj.gov/programs/energy-efficiency/cea-energy-and-water-benchmarking) · [Board order](https://www.nj.gov/bpu/pdf/boardorders/2022/20220907/8C%20ORDER%20Energy%20and%20Water%20Benchmarking%20Program.pdf#page=37)
