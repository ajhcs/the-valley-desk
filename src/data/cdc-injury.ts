// ops/commons_cdc_injury.py stores a processing date and optional status
// in "other". Only these complete labels describe a county-wide value.
export const injuryCounty = "regional:cdc-psx4-wq38";
export function injuryMetadata(id: string, other: string, suppressed: number) {
  if (!/^cdc-psx4-wq38\/(drug-overdose|homicide|suicide|firearm-(injury|homicide|suicide))-(deaths|rate)$/.test(id)) return false;
  const match = /^CDC analysis (\d{4}-\d{2}-\d{2})(?: · (.+))?$/.exec(other);
  if (!match) return false;
  const time = Date.parse(match[1]!);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== match[1]) return false;
  const status = match[2];
  if (id.endsWith("-deaths")) return suppressed ? status === "Suppressed count" : status === undefined;
  return suppressed ? status === "Suppressed rate" : status === "Modeled rate" || status === "Reported rate";
}
