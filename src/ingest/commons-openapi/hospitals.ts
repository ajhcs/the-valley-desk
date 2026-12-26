import {
  array, csv, failure, flag, integer, json, nullable, number, query, rateLimit, record, ref, segment, success, text, unavailable,
} from "./shared";

const values = (...options: string[]) => ({ ...text, enum: options });
const dictionary = (additionalProperties: object) => ({ type: "object", additionalProperties });
const strings = array(text);
const maybeText = nullable(text);
const maybeCount = nullable(integer);
const cursor = { next_after: maybeText, next: maybeText };
const hospitalType = values("acute", "cancer", "childrens", "critical_access", "psychiatric", "rehabilitation",
  "long_term", "veterans", "defense", "federal", "state_institution", "transplant", "unit", "other");
const availability = { prices: flag, drug_prices: flag, finances: flag, quality: flag, program_340b: flag };
const participation = values("participating", "ended", "future", "none");
const contractStatus = values("active", "ended", "future");
const hospital = {
  id: text, name: text, type: text, status: text,
  ccn: { ...maybeText, description: "Keep as text, including unit suffixes. Licensed sites without a Medicare number have null here." },
  county_fips: text, county: text, counties: strings, city: maybeText, parent: maybeText, parent_name: maybeText,
};
const site = { site_id: text, name: text, county_fips: maybeText };
const bedSource = { source: text, meaning: text };
const countyHospital = record({ id: text, name: text, type: text, status: text, campus_of: text }, ["id", "name", "type", "status"]);
const kind = values("site", "medicare_provider", "financial_reporter", "price_file_host");
const use = values("as_filed", "provider_file", "located", "mailing");
const decisionStatus = values("resolved", "unresolved");
const entityStatus = values(...decisionStatus.enum, "none");
const entity = { id: text, kind, name: text, state: maybeText };
const source = { source_url: text, source_locator: text };
const decision = {
  entity_id: text, report_id: { ...text, description: "Empty for a decision about the whole entity." },
  use, county_fips: maybeText, county_name: text, published_value: text,
  decision: values("placed", "outside_region", "confirmed", "conflicts", "missing", "placeholder", "retained", "unverified"),
  status: decisionStatus, method: text, evidence_url: text, evidence_locator: text, decided: text, note: text,
};

export const schemas = {
  HospitalAmbiguous: record({
    error: values("ambiguous"), message: text, choices: array(record({ kind: text, id: text, href: text })),
  }),
  HospitalCampus: record({ ...site, city: maybeText, kind: values("campus", "outpatient"), relationship: text },
    ["site_id", "name", "kind"]),
  HospitalListRow: record({
    ...hospital, href: text, sites: integer, stars: maybeCount, price_files: integer,
    data: record(availability, []), has_340b: participation, reporting_note: text,
    campuses: array(ref("HospitalCampus")),
    elsewhere: array({ anyOf: [ref("HospitalCampus"), record({ name: text, county_fips: text, city: maybeText })] }),
  }, ["id", "ccn", "name", "county_fips", "type", "status", "href"]),
  HospitalBeds: record({
    certified: nullable(record({ count: maybeCount, as_of: text, ...bedSource })),
    licensed: nullable(record({ count: integer, staffed: maybeCount, sites: maybeCount, ...bedSource })),
    cost_report: nullable(record({
      period_end: text, hospital: maybeCount, with_units: maybeCount, adults_peds: maybeCount, filed_as: text, ...bedSource,
    }, ["period_end", "hospital", "with_units", "adults_peds", "filed_as"])),
    gap: nullable(record({ beds: integer, explained: flag, kind: text, reason: text })), rule: text,
  }, ["certified", "licensed", "cost_report", "gap"]),
  HospitalQuality: record({
    stars: maybeCount, rating_status: maybeText, name_as_reported: maybeText, hospital_type: maybeText, ownership: maybeText,
    emergency_services: nullable(flag), in_care_compare: nullable(flag), birthing_friendly: nullable(flag),
    op_35: dictionary(record({ rate_per_100: nullable(number), compared_to_national: maybeText, status: maybeText, period_end: maybeText })),
    pps_exempt_cancer_hospital: flag, release: maybeText, href: text, rating_note: text,
    groups: nullable(dictionary(record({ better: maybeCount, measures: maybeCount, no_different: maybeCount, worse: maybeCount }, ["measures"]))),
    periods: array(record({ label: text, start: text, end: text, measures: integer })),
    ownership_checked: record({ value: text, class: text, status: text, basis: text, medicare: maybeText, evidence: strings }),
  }, ["stars"]),
  HospitalProgram: record({
    status: participation, status_label: maybeText, registered_outside: flag, entity_id: maybeText,
    prior_participation: nullable(record({
      ccn: text, name: text, county_fips: text, status_label: text, export_checked: text,
      evidence: array({ oneOf: [
        record({ kind: text, source_url: text, amount_usd: number, years: text }),
        record({ kind: text, source_url: text, audit_fiscal_year: integer, id_340b: text }),
      ] }),
    })),
    registrations: array(record({
      id_340b: text, type: text, status: values("participating", "ended", "future"),
      start: maybeText, end: maybeText, termination_reason: maybeText,
    })),
    sites: record({ participating: integer, ended: integer, future: integer, total: integer }),
    contract_pharmacies: record({ active: integer, ended: integer, future: integer }),
    dsh_pct: nullable(number), dsh_period_end: maybeText, remedy_usd: nullable(number),
    audits: array(record({ fiscal_year: integer, findings: strings, sanctions: strings, corrective_action_status: maybeText, record_id: text })),
    medicaid_carve_in: nullable(record({ latest_quarter: maybeText, registrations_listed: integer })),
    disclosures: integer, as_of: text,
  }, ["status"]),
  HospitalCard: record({
    ...hospital, names: strings, short_name: maybeText, filed_as: array(record({ name: text, sources: strings })),
    type_label: text, closed: nullable(record({ basis: text, label: text, on: text, source: text })),
    terminated_on: maybeText, termination_reason: maybeText, successor: maybeText, reports_under: maybeText,
    state: text, address: text, no_medicare_number: text, beds: maybeCount, bed_counts: nullable(ref("HospitalBeds")),
    covers: nullable(record({
      campuses: array(ref("HospitalCampus")), count: { ...integer, description: "Distinct campuses excluding outpatient sites." }, note: text,
    }, ["campuses", "count"])),
    sites: array(record(site, ["site_id", "name"])),
    identifiers: record({ ein: strings, npi_count: integer, id_340b: strings, va_station: strings, state_facility_id: maybeText }, ["ein"]),
    price_files: array(record({
      id: text, name: text, publisher_name: text, updated: maybeText, basis: text, href: text, drug_prices_href: maybeText,
    }, ["id", "name"])),
    drug_prices: nullable(record({ files: integer, drugs: integer, negotiated_median: maybeText, convention: text }, ["files", "drugs", "negotiated_median"])),
    program_340b: nullable(ref("HospitalProgram")), quality: nullable(ref("HospitalQuality")),
    records: record({ by_track: dictionary(integer), subjects: dictionary(text) }, ["by_track"]),
    links: record({
      records: text, finances: maybeText, history: strings, coverage: strings, institutions: maybeText, drug_prices: strings,
      hospital_prices: strings, program_340b: maybeText, contract_pharmacies: maybeText,
    }, []),
  }, ["id", "ccn", "name"]),
  HospitalContract: record({
    pharmacy: text, status: contractStatus, chain: maybeText, store: maybeText, street: maybeText,
    city: maybeText, state: maybeText, zip: maybeText, county_fips: maybeText, county: maybeText, begin: text, end: maybeText,
    id_340b: text, contract_id: text, record_id: text, parent_company: text, county_match: text, registered_outside: flag,
    cancelled_before_start: flag, dates_out_of_order: flag, no_longer_in_opais_since: text,
    store_closed: record({ register_status: text, store_status: text, reports: array(record({ publisher: text, published: text, url: text })) }, ["reports"]),
  }, ["pharmacy", "status"]),
  HospitalContractPage: record({ id: text, contract_pharmacies: array(ref("HospitalContract")), ...cursor }),
  HospitalCountyProgram: record({
    contract_network: ref("ProgramContractCounts"),
    county_fips: text, county: text, population: maybeCount, registrations: integer, participating: integer,
    participating_hospital_sites: integer, participating_other: integer, hospital_ccns: integer, not_participating: integer,
    per_100k: nullable(number), contracts_active: integer, contracts_ended: integer, contracts_future: integer,
    outside_contracts_active_here: integer, pharmacies_active: integer, parent_hospitals: integer,
    sites_of_outside_hospitals: integer, parent_other_entities: integer,
    outside_top_site: nullable(record({ name: text, city: maybeText, state: maybeText, active: integer, mail_order: flag })),
    remedy_usd: number, remedy_providers: integer, remedy_positive: integer, audits: integer,
    medicaid_carve_in_latest: record({ quarter: maybeText, registrations: integer }), participating_by_year: dictionary(integer),
  }, ["county_fips"]),
  HospitalCountyCard: record({
    id: text, fips: text, name: text, state: text,
    population: nullable(record({ total: integer, age_65_and_over: integer, sources: strings, period: text, href: text })),
    hospitals: array(countyHospital), former_hospitals: array(countyHospital), price_files: integer,
    program_340b: nullable(ref("HospitalCountyProgram")),
    links: record({ hospitals: text, records: text, "340b_events": text, hospital_prices: text }),
    observations_note: text, observations_template: record({
      path: text, requires: values("measure_id"), filters: record({
        op: values("and"), content: array(record({ op: values("="), content: record({ field: values("county", "measure_id"), value: text }) })),
      }),
    }),
  }, ["fips", "name", "observations_note", "observations_template"]),
  HospitalInstitutionList: record({
    filters: record({ kind: values("", ...kind.enum), county_status: values("", ...decisionStatus.enum) }), total: integer,
    entities: array(record({ ...entity, unresolved: integer, decisions: integer, county_status: entityStatus, href: text })), csv: text,
  }),
  HospitalCountyDecision: record(decision),
  HospitalInstitutionDetail: record({
    entity: record({ ...entity, source: text, ...source }),
    identifiers: array(record({ entity_id: text, namespace: text, identifier: text, role: text, ...source })),
    links: array(record({
      direction: values("out", "in"), from_id: text, to_id: text, relationship: text, valid_from: maybeText,
      valid_to: maybeText, observed: maybeText, source: text, evidence_url: text, evidence_locator: text,
      other_id: text, other_kind: kind, other_name: text,
    })),
    counties: array(ref("HospitalCountyDecision")), county_status: entityStatus,
    related_counties: array(record({ ...decision, entity_name: text, entity_kind: kind }, [...Object.keys(decision), "entity_name"])),
    reporters: array(record({ id: text, name: text, reports: integer, sites: maybeCount })),
    reports: array(record({
      id: text, reporter_id: text, source: text, source_record_id: text, period_start: maybeText,
      period_end: text, in_commons: { ...integer, enum: [0, 1] }, ...source,
    })),
    report_counts: record({ total: integer, in_commons: integer }),
  }),
};

const guarded = { 429: rateLimit, 503: unavailable };
const checked = { ...guarded, 400: failure("Invalid parameter or identifier.") };
const hospitalResponses = {
  ...checked,
  300: success("No unique hospital match. Follow a choice, checking its kind first.", ref("HospitalAmbiguous")),
  404: failure("No hospital has this identifier."),
};
const hospitalId = {
  ...segment("id", "Hospital ID, CCN or indexed alias such as a site ID, 340B ID, price file ID or EIN.", "facility:390174"),
  schema: { ...text, pattern: "^[A-Za-z0-9][A-Za-z0-9:._ -]{0,119}$" },
};
const county = "Regional five-digit FIPS or county name, case insensitive with optional County suffix.";
const format = query("format", "Choose the response format.", { ...values("json", "csv"), default: "json" });
const pagination = [
  query("after", "Use next_after from the preceding page with the same filters.", { ...text, minLength: 1, maxLength: 200, pattern: "^[^\\x00-\\x1f\\x7f]+$" }),
  query("size", "Rows per page.", { ...integer, minimum: 1, maximum: 100, default: 50 }), format,
];
const download = { "Content-Disposition": { description: "CSV attachment filename.", schema: text } };
const paged = (description: string, schema: object) => ({
  description, content: { ...json(schema), ...csv }, headers: {
    ...download, Link: { description: "Next CSV page when available.", schema: text },
    "X-Next-After": { description: "Continuation key when another CSV page exists.", schema: text },
  },
});

export const paths = {
  "/api/data/v1/hospitals": { get: {
    operationId: "listHospitals", summary: "List hospitals, units and programs",
    description: "County matches the filing county or a linked campus. Availability may include a parent hospital’s data. A shared price file alone does not establish joint Medicare reporting.",
    parameters: [
      query("county", county + " Repeated values must identify the same county."),
      query("status", "Open includes listed entries. Use all to include every status.", { ...values("open", "closed", "program", "unit", "all"), default: "open" }),
      query("type", "Hospital type.", hospitalType), query("has", "Require a data category.", values(...Object.keys(availability))),
      ...pagination,
    ],
    responses: { ...checked, 200: paged("Hospital rows and continuation links.", record({ hospitals: array(ref("HospitalListRow")), ...cursor })) },
  } },
  "/api/data/v1/hospitals/{id}": { get: {
    operationId: "getHospitalCard", summary: "Look up a hospital and its reporting relationships",
    description: "A direct ID takes precedence over aliases. Check program_340b.status for participation. A program link may exist without a registration.",
    parameters: [hospitalId],
    responses: { ...hospitalResponses, 200: success("Hospital, campuses, identifiers, source summaries and links.", ref("HospitalCard")) },
  } },
  "/api/data/v1/hospitals/{id}/contract-pharmacies": { get: {
    operationId: "listHospitalContractPharmacies", summary: "List a hospital’s 340B pharmacy contracts",
    description: "One row per contract. A pharmacy can appear several times. Supply each query parameter once and retain status when paging.",
    parameters: [hospitalId, query("status", "Contract status in the register. Omit for all statuses.", contractStatus), ...pagination],
    responses: { ...hospitalResponses, 200: paged("Contracts for the resolved hospital ID.", ref("HospitalContractPage")) },
  } },
  "/api/data/v1/institutions": { get: {
    operationId: "queryInstitutions", summary: "Crosswalk hospital sites, Medicare providers, financial reporters and price file hosts",
    description: "Omit selectors to list entities or use one of id, ccn, ein and site for JSON detail. Reports count once across linked sites. Hosting alone establishes no ownership. CSV returns individual county decisions.",
    parameters: [
      query("id", "Entity ID, including provider:390115A for a unit with a longer CCN.", { ...text, pattern: "^(site|provider|reporter|price-file-host):[\\w:.-]+$", maxLength: 200 }),
      query("ccn", "Medicare provider CCN.", { ...text, pattern: "^[0-9A-Z]{6}$" }),
      query("ein", "Reviewed IRS filer EIN.", { ...text, pattern: "^[0-9]{9}$" }),
      query("site", "Roster site ID such as nj:NJ10402.", { ...text, pattern: "^[\\w:.-]+$", maxLength: 160 }),
      query("kind", "Entity kind for the list or CSV.", kind),
      query("county_status", "List by entity status or filter individual CSV decisions. Any unresolved decision marks the entity unresolved.", decisionStatus),
      query("entity_status", "CSV only. Select entities by their overall status before filtering decisions.", decisionStatus),
      query("use", "Geographic use for CSV rows or the list’s CSV link.", use), format,
    ],
    responses: {
      ...checked, 404: failure("No institution matches the JSON detail selector."),
      200: { description: "Entity list, one identity crosswalk, or CSV of county decisions.", headers: download,
        content: { ...json({ oneOf: [ref("HospitalInstitutionList"), ref("HospitalInstitutionDetail")] }), ...csv } },
    },
  } },
  "/api/data/v1/counties": { get: {
    operationId: "listCounties", summary: "List the nine regional counties",
    responses: { ...guarded, 200: success("County names, FIPS codes and card links.", record({ counties: array(record({ fips: text, name: text, href: text })) })) },
  } },
  "/api/data/v1/counties/{county}": { get: {
    operationId: "getCountyCard", summary: "Get county population, hospitals, price file counts and 340B activity",
    description: "Campuses may share hospital IDs. To query observations, replace {measure_id} in the template and send the full filters object as a single parameter.",
    parameters: [segment("county", county, "42101")],
    responses: { ...checked, 200: success("County card and observation query template.", ref("HospitalCountyCard")), 404: failure("No card for this regional county.") },
  } },
};
