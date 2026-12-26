// What each office counts, in its own terms. Every line here was read in the publisher's own notes, linked under `notes`.
export const PA = {
  what: "Died in the county",
  causes: "Accidents, undetermined intent and some homicides",
  about: "Pennsylvania counts overdose deaths by county of death, regardless of residence. It includes accidental deaths, deaths of undetermined intent and some homicides. It excludes suicides, intentional harm by poisoning and deaths from alcohol alone.",
  noRate: "Deaths counted by county of death cannot be used to calculate a resident death rate.",
  marked: "2024 is provisional, as of October 2025.",
  notes: "https://www.pa.gov/content/dam/copapwp-pagov/en/health/documents/topics/documents/opioids/OverdoseDataTechnicalNotes.pdf",
};
export const OFFICES = {
  cdc: { name: "CDC count", by: "CDC", ink: "text", what: () => "Residents, wherever they died", group: "home", causes: "Accidental and undetermined causes", figure: "Accidental and undetermined causes", records: "National Vital Statistics System", set: "regional:cdc-psx4-wq38", notes: "https://www.cdc.gov/injury-violence-data/about/index.html",
    about: "Residents, wherever they died, by the county on the death certificate. Accidental and undetermined causes. Rates are deaths divided by the people living there and are not adjusted for age. The CDC does not give the population year for each rate: it uses the census where there is one, and otherwise the latest Census Bureau estimate there is, which can be a year or more behind.", marked: "June 2025 to May 2026 is provisional." },
  vital: { name: "City death records", by: "City of Philadelphia, Department of Public Health", ink: "text", what: () => "Residents, wherever they died", group: "home", causes: "Accidental causes", figure: "Accidental causes", from: "Pennsylvania’s death records", set: "regional:philadelphia-vital-citywide", notes: "https://metadata.phila.gov/#home/datasetdetails/61c23fb963d616001ef54695/",
    about: "Residents’ accidental overdoses, the City’s own citywide total, from its vital statistics. The City also gives them by planning district and withholds a district with fewer than 10. The districts add to less than the total: the rest are in no district, or withheld.", marked: "2025 is preliminary." },
  drugs: { name: "City drug count", by: "Philadelphia Department of Public Health", ink: "rust", what: () => "Died in the city, residents or not", group: "city", causes: "Accidental causes", figure: "Accidental causes, from the Medical Examiner", from: "the Medical Examiner’s Office", cited: "Philadelphia Department of Public Health. Health of the City.", set: "regional:philadelphia-health-of-the-city", notes: "https://www.substanceusephilly.com/fatal-overdoses",
    about: "The Medical Examiner’s Office counts accidental drug overdose deaths in Philadelphia regardless of residence. The City’s drug count excludes deaths of undetermined intent and all homicides." },
  state: { name: "State estimate", by: "Pennsylvania Department of Health", ink: "hollow", what: () => PA.what, group: "county", causes: PA.causes, figure: PA.causes, set: "regional:pa-estimated-drug-overdose-deaths", notes: PA.notes,
    about: `${PA.about} ${PA.noRate}`, marked: PA.marked },
};
/** The City gives its death records a second time, in its Health of the City report. The page checks, year by year, that the two agree. */
export const REPORT = { name: "City death records, as first reported", by: "Philadelphia Department of Public Health", causes: "", figure: "Causes not stated, from death records", from: "Pennsylvania’s death records", cited: "Philadelphia Department of Public Health. Health of the City.", set: "regional:philadelphia-health-of-the-city", notes: "https://philadelphiapublichealth.shinyapps.io/health-of-the-city/#technical-notes", };
/** The offices by the thing that sets their counts apart, in the order they stand in the drawing. */
export const GROUPS = [["city", "Died in the city, residents or not"], ["home", "Residents, wherever they died"], ["county", PA.what]];
export const KEYS = ["drugs", "cdc", "vital", "state"];
/** Years the publisher itself marks as not final. The snapshot keeps this mark only for the City’s vital statistics, read from the data; the others were read at the source on December 23, 2026. */
export const EARLY = { cdc: { 2026: "provisional" }, cause: { 2021: "preliminary" }, state: { 2024: "provisional" } };
