/**
 * Regional datasets whose values load into the data commons, by kind. It mirrors the `include`
 * flags in scripts/regional-data/commons/*.json; test/data-commons.test.ts keeps them in step.
 */
export const commonsDatasets: Record<string, "observations" | "places"> = {
  "regional:acs-2024-commute": "observations",
  "regional:acs-2024-disability": "observations",
  "regional:acs-2024-health-insurance": "observations",
  "regional:acs-2024-poverty": "observations",
  "regional:acs-2024-rent-burden": "observations",
  "regional:cdc-cwsq-ngmh": "observations",
  "regional:cdc-eav7-hnsx": "observations",
  "regional:cdc-kn79-hsxy": "observations",
  "regional:cdc-p56q-jrxg": "observations",
  "regional:cdc-swc5-untb": "observations",
  "regional:dvrpc-2050-population-employment-forecasts": "observations",
  "regional:dvrpc-regional-health-indicators": "observations",
  "regional:nj-acute-care-facilities": "places",
  "regional:nj-naloxone365": "places",
  "regional:pa-estimated-drug-overdose-deaths": "observations",
  "regional:pa-hospitals-2025": "places",
  "regional:pa-influenza-rsv-cases-2026-2027": "observations",
};
