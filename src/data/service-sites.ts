// Each of these sources lists physical service locations. Other place datasets can count
// samples, assessed waterways or properties, so they have a separate index.
export const opioidTreatmentSites = "regional:cms-opioid-treatment-program-providers-2026-12-01";
export const dialysisSites = "regional:cms-dialysis-facilities";
export const phillyFoodSites = "regional:philadelphia-free-food-meal-sites";
export const regionalFoodSites = "regional:food-sites-region";
export const siteTitles: Record<string, string> = {
  "regional:pa-hospitals-2025": "Pennsylvania hospitals",
  "regional:pa-nursing-homes": "Pennsylvania nursing homes",
  "regional:nj-acute-care-facilities": "New Jersey licensed health care facilities",
  "regional:nj-naloxone365": "New Jersey Naloxone365 pharmacies",
  [phillyFoodSites]: "Philadelphia food and meal sites",
  [regionalFoodSites]: "Food and meal sites outside Philadelphia",
  "regional:hrsa-health-center-sites": "HRSA health center sites",
  [opioidTreatmentSites]: "CMS opioid treatment providers",
  [dialysisSites]: "Medicare dialysis clinics",
};
export const serviceSiteIds = new Set(Object.keys(siteTitles));
