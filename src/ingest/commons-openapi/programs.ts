import {
  array, csv, failure, flag, integer, json, nullable, number, query, rateLimit, record, ref,
  segment, success, text, unavailable,
} from "./shared";

const options = (...values: string[]) => ({ ...text, enum: values });
const day = { ...text, format: "date" };
const date = nullable({ ...text, pattern: "^[0-9]{4}(-[0-9]{2}-[0-9]{2})?$" });
const maybe = nullable(text);
const amount = nullable(number);
const strings = array(text);
const map = (additionalProperties: object) => ({ type: "object", additionalProperties });
const counts = map(integer);
const pairs = (value: object) => array({ type: "array", prefixItems: [text, value], minItems: 2, maxItems: 2 });
const ranked = pairs(integer);
const county = "One regional county by name (case insensitive, optional County suffix) or five-digit FIPS. Repeated values must agree.";
const identifier = { ...text, pattern: "^[A-Za-z0-9][A-Za-z0-9:._ -]{0,119}$" };
const id = { ...segment("id", "Covered entity ID or alias, including the HRSA registration ID.", "DSH390174"), schema: identifier };
const paging = [
  query("size", "Rows per page.", { ...integer, minimum: 1, maximum: 100, default: 50 }),
  query("after", "Use next_after from the preceding page with the same filters.", { ...text, minLength: 1, maxLength: 200 }),
  query("format", "Response format.", { ...options("json", "csv"), default: "json" }),
];
const errors = { 400: failure("Invalid parameter or path."), 429: rateLimit, 503: unavailable };
const lookup = {
  ...errors, 300: success("Select an entity from the identifier matches.", ref("HospitalAmbiguous")),
  404: failure("No covered entity resolved."),
};
const paged = (description: string, name: string) => ({
  description, content: { ...json(ref(name)), ...csv },
  headers: {
    Link: { description: 'Next CSV page with rel="next" when more rows exist.', schema: text },
    "X-Next-After": { description: "Cursor for the next CSV page when present.", schema: text },
  },
});

export const paths = {
  "/api/data/v1/340b": {
    get: {
      operationId: "get340bOverview", summary: "Read regional 340B participation and source coverage",
      description: "Annual and monthly series reconstruct activity from the registry snapshot. In region, band and counties, contracts_active, contracts_ended and contracts_future are date statuses for all rows. Use contract_network where available for counts excluding reversed dates. County counts follow the contracting registration. Outside contracts follow pharmacy county. Repeat registrations and dropped entries can leave gaps. No drug acquisition prices are reported.",
      parameters: [query("county", county + " Filters only the counties array. Regional totals and other lists stay unchanged.")],
      responses: { 200: success("Regional overview.", ref("ProgramOverview")), 404: failure("Overview unavailable."), ...errors },
    },
  },
  "/api/data/v1/340b/dsh": {
    get: {
      operationId: "get340bDsh", summary: "Compare hospital DSH percentages by registration status",
      description: "Uses the latest county-linked Medicare cost report with Worksheet E Part A line 33 per CCN. A percentage alone cannot establish eligibility.",
      parameters: [query("county", county + " Validated only. The DSH tables always cover the full roster.")],
      responses: { 200: success("Reports grouped by status.", ref("ProgramDsh")), 404: failure("DSH table unavailable."), ...errors },
    },
  },
  "/api/data/v1/340b/entities/{id}": {
    get: {
      operationId: "get340bEntity", summary: "Read a hospital or other covered entity and its registrations",
      description: "Status reflects the registry export. Medicaid listings cover fee-for-service carve-ins by quarter. Missing audits or listings support no compliance or carve-out inference.",
      parameters: [id], responses: { 200: success("Covered entity.", ref("ProgramEntity")), ...lookup },
    },
  },
  "/api/data/v1/340b/entities/{id}/contract-pharmacies": {
    get: {
      operationId: "list340bEntityContracts", summary: "List pharmacy contracts for a covered entity",
      description: "Supply each parameter once. Keep status unchanged while paging. Contracts with reversed dates remain in this list and are excluded from network counts.",
      parameters: [id, query("status", "Omit for all statuses.", options("active", "ended", "future")), ...paging],
      responses: { 200: paged("One page of contracts.", "HospitalContractPage"), ...lookup },
    },
  },
  "/api/data/v1/340b/events": {
    get: {
      operationId: "list340bEvents", summary: "List HRSA audits, hospital disclosures, Medicare remedies and policy records",
      description: "Newest year first, exact days before year-only dates, undated last. Record ID breaks ties in descending order. A disclosure appears once per record even when several hospitals match. Amounts belong to the filing and can overlap Medicare remedies. Supply only listed parameters, once except county. Restart without after when the release changes.",
      parameters: [
        query("kind", "Omit to mix all four kinds.", options("audit", "disclosure", "remedy", "policy")),
        query("county", county + " Matches primary or listed counties. With subject_id, requires the same hospital and county pair for disclosures and both primary values otherwise."),
        query("subject_id", "Exact subject ID or, for disclosures, a linked facility ID such as facility:390329. Aliases are not resolved.", identifier),
        ...paging,
      ],
      responses: { 200: paged("One page of records. A cursor belongs to this release and selection.", "ProgramEventPage"), ...errors },
    },
  },
};

const evidence = { record_id: text, source_url: text };
const period = { period_start: date, period_end: date };
const commonEvent = {
  ...evidence, title: text, date, date_basis: maybe, date_precision: options("day", "year", "unknown"),
  entity: text, county_fips: maybe, counties: strings, subject_id: text, entity_ids: strings,
};
const audit = {
  ...evidence, fiscal_year: integer, findings: strings, findings_as_published: strings,
  published_id_340b: maybe, matched_registrations: strings, match_note: maybe, sanctions: strings,
  corrective_action_status: text, closed_on: nullable(day), audited_340b_ids: strings,
};
const disclosure = { ...evidence, ...period, date, amount_kind: maybe, amount_usd: amount, scope: text };
const status = options("participating", "future", "ended");
const laneStatus = options(...status.enum, "none");
const lane = array(ref("ProgramDshHospital"));
const dshRule = { test: text, threshold_pct: number, comparison: text };
const dshSummary = {
  lane_counts: record({ participating: integer, future: integer, ended: integer, none: integer }),
  at_cap: integer, near_threshold: array(record({ ccn: text, name: text, dsh_pct: number, status: laneStatus, rrc_or_sch: flag })),
  counts: record({ reports: integer, ccns: integer, ccns_with_line33: integer }),
};
const report = {
  dsh_pct: number, patient_pct: amount, period_end: day, control: text, received: nullable(day),
  county_fips: text, name: text, record_id: text, history: pairs(number),
};
const registration = {
  id_340b: text, type: text, status, start: nullable(day), end: nullable(day), termination_reason: maybe,
  parent_id_340b: maybe, site: text, city: text, county_fips: maybe,
};
const hospital = { id: text, ccn: text, name: text, county_fips: maybe, status };
const paid = { ccn: text, name: text, usd: number };
const activity = { participating: integer, registrations: integer, contracts_active: integer, contracts_ended: integer, contracts_future: integer };

// Older unified releases omit the extra fields until the next load.
const extended = (required: Record<string, object>, extra: Record<string, object>) =>
  record({ ...required, ...extra }, Object.keys(required));

export const schemas = {
  ProgramContractCounts: {
    description: "Total equals active plus ended plus future. Add dates_out_of_order for the full list. Equal dates count as both events with zero active days.",
    ...record({ active: integer, ended: integer, future: integer, total: integer, dates_out_of_order: integer }),
  },
  ProgramEventPage: record({
    events: array({ oneOf: [ref("ProgramAuditEvent"), ref("ProgramDisclosureEvent"), ref("ProgramRemedyEvent"), ref("ProgramPolicyEvent")] }),
    next: maybe, next_after: maybe,
  }),
  ProgramAuditEvent: record({
    ...commonEvent, ...audit, kind: options("audit"), date_precision: options("fiscal_year", "day", "unknown"),
    date_basis: options("audit fiscal year"), same_organization_audits: nullable(strings),
  }),
  ProgramDisclosureEvent: {
    description: "Date uses period end, then document date, then period start when available. Older records can have an uncertain date basis.",
    ...record({ ...commonEvent, ...disclosure, kind: options("disclosure"), disclosure_kind: text, covers_hospitals: nullable(strings) }),
  },
  ProgramRemedyEvent: {
    description: "Final rule publication or period end. A published zero is a payment result.",
    ...record({ ...commonEvent, ...period, kind: options("remedy"), ccn: text, amount_usd: amount, annual_usd: map(amount) }),
  },
  ProgramPolicyEvent: {
    description: "Includes manufacturer notice index entries. The directory date can differ from dates in the notice.",
    ...record({
      ...commonEvent, kind: options("policy"), entity: maybe, jurisdiction: maybe, policy_kind: maybe,
      policy_status: maybe, summary: maybe, record_type: text,
    }),
  },
  ProgramDsh: record({
    ...dshSummary, as_of: day, rules: array(record({ ...dshRule, applies_to: text, source_url: text })),
    cap_pct: number, lanes: record({ participating: lane, future: lane, ended: lane, none: lane }),
    near_range_pct: array(number), basis: text, caution: strings,
  }),
  ProgramDshHospital: record({
    ...report, ccn: text, id: text, county: text, status: laneStatus, entity_types: strings, rrc_or_sch: flag,
    at_cap: flag, start: nullable(day), termination_reason: maybe, cap: nullable(ref("ProgramDshCap")),
    register_conflict: nullable(ref("ProgramRegisterConflict")), status_label: maybe,
  }),
  ProgramDshCap: record({
    adjustment_pct: number, patient_pct: amount, patient_pct_year_end: nullable(day),
    report_year_ends: array(day), later_reports_without_percentage: array(day),
  }),
  ProgramRegisterConflict: record({
    register_ids: strings, register_reason: strings, register_termination_date: array(day), register_last_edit_dates: array(day),
    cost_reports: array(record({ year_end: day, adjustment_pct: number, patient_pct: amount })), searched: text,
  }),
  ProgramAudit: record({ ...audit, name: text }),
  ProgramDisclosure: record({ ...disclosure, kind: text, name: text, summary: text }),
  ProgramEntity: record({
    id: text, kind: options("hospital", "covered-entity"), ccn: maybe, name: text, site_name: maybe,
    entity_type: text, entity_type_label: maybe, entity_types: strings, grant_number: maybe, street: maybe,
    city: text, state: text, zip: maybe, county_fips: maybe, county: maybe, counties: strings,
    registered_outside: flag, has_hospital_profile: flag, status, as_of: day, id_340b: strings, parent_id_340b: strings,
    registrations: array(record({ ...registration, no_longer_in_opais_since: day }, Object.keys(registration))),
    sites: record({ participating: integer, ended: integer, future: integer, total: integer }),
    identifiers: record({ npi_count: integer, medicaid_number_count: integer }),
    contract_pharmacies: ref("ProgramNetwork"), dsh: nullable(record(report)), dsh_pct: amount,
    dsh_cap: nullable(ref("ProgramDshCap")), register_conflict: nullable(ref("ProgramRegisterConflict")),
    medicaid_carve_in: nullable(record({
      quarters: counts, ended_by_quarter_start: integer, latest_quarter: maybe, registrations_listed: integer,
      npi_count: integer, medicaid_number_count: integer, billing_states: strings,
    })),
    audits: array(ref("ProgramAudit")), remedy_usd: amount, remedy_annual_usd: nullable(map(amount)),
    disclosures: array(ref("ProgramDisclosure")), record_ids: map(strings), record_counts: counts,
  }),
  ProgramNetwork: record({
    active: integer, ended: integer, future: integer, total: integer, dates_out_of_order: integer,
    own_county_active: integer, pharmacies_active: integer,
    by_county: array(record({ county_fips: maybe, county: text, active: integer })),
    top_chains: ranked, top_chain_filed_names: map(strings), top_chain_filed_name_count: counts,
    closed_stores_listed: integer, series_monthly: ranked, begins_by_month: counts, ends_by_month: counts,
  }),
  ProgramOverview: record({
    as_of: day,
    region: extended({
      ...activity, future_registrations: integer, covered_entities: integer, hospital_ccns: integer,
      contracts: integer, dates_out_of_order: integer, outside_contracts: integer, outside_active: integer,
      outside_entities: integer, pharmacies_active: integer, outside_pharmacies_active: integer,
      outside_top_site: nullable(record({ name: text, city: text, state: text, active: integer, mail_order: flag })),
    }, { contract_network: ref("ProgramContractCounts"), outside_contract_network: ref("ProgramContractCounts") }),
    band: extended({
      ...activity, participating_by_year: counts, contracts_jan2025: nullable(integer), contracts_active_each_january: counts,
      medicaid_carve_in_by_quarter: counts, medicaid_carve_in_latest: nullable(integer), audits: integer,
      audit_by_fy: counts, audits_no_adverse_finding: integer, remedy_usd: number,
    }, { contract_network: ref("ProgramContractCounts") }),
    counties: array(ref("HospitalCountyProgram")),
    by_year: extended({
      years: array(integer), contracts_begun: array(integer), contracts_ended: array(integer),
      registrations_started: array(integer), registrations_ended: array(integer), future_contracts: integer, partial_year: integer,
    }, { first_contract_end: nullable(day) }),
    termination_reasons: ranked,
    audits: record({
      count: integer, by_fy: counts, no_adverse_finding: integer, findings: ranked, sanctions: ranked,
      corrective_action_status: ranked, finding_groups: strings, label_to_group: map(text),
      trend_note: text, counties_with_audits: integer,
    }),
    remedy: record({
      providers: integer, positive: integer, total_usd: number, annual_usd: map(number),
      top: array(record({ ...paid, id: text, county_fips: maybe })), final_rule: text,
    }),
    disclosures: record({ count: integer, with_amount: integer, by_kind: counts, by_scope: counts }),
    dsh: record({ ...dshSummary, rules: array(record(dshRule)) }),
    monthly_active_contracts: record({ basis: text, all: ranked, hospitals: ranked }),
    policy_milestones: array(record({ date, title: text, manufacturer: maybe, jurisdiction: text, record_id: text })),
    notice_index_count: integer,
    hospitals: array(record({ ...hospital, registered_outside: flag, state: text }, Object.keys(hospital))),
    remedy_review: nullable(record({
      ...period, heading: text, hospitals_listed: integer, hospitals_paid: integer, total_usd: number,
      by_county: array(record({ county_fips: text, county: text, hospitals_paid: integer, usd: number })),
      not_comparable_with: text, source_url: text,
    })),
    remedy_comparisons: array(record({
      id: text, subject_id: text, name: text, comparable: flag, statement_usd: amount, statement_text: maybe,
      statement_period: nullable(array(date)), list_usd: amount, difference_usd: amount, includes: maybe,
      hospitals_summed: nullable(array(record(paid))), what_it_shows: maybe,
    })),
    manufacturer_notices: array(extended({ ...evidence, manufacturer: text, directory_date: day, dates_stated: strings },
      { text_read: { ...flag, description: "False means unread text. An empty date list means no match was extracted." } })),
    earlier_participants: array(record({
      ccn: text, name: text, county_fips: maybe, status_label: text, export_checked: day,
      evidence: array(record({
        kind: text, source_url: text, amount_usd: number, years: text, audit_fiscal_year: integer, id_340b: text,
      }, ["kind", "source_url"])),
    })),
    not_in_export: text,
    closed_stores: array(record({
      contract_id: text, entity_id: text, id_340b: text, county_fips: maybe, county: maybe, pharmacy: text,
      store: maybe, street: text, city: text, state: text, begin: day, register_status: text, store_status: text,
      reports: array(record({ publisher: text, published: day, url: text })),
    })),
    sources: array(record({
      track: text, source_id: text, title: maybe, publisher: maybe, url: maybe, records: integer, record_types: counts,
      dates: record({
        opais_export: day, snapshot_first: day, snapshot_latest: day, latest_period: date,
        cms_processing_latest: day, final_rule_published: day,
      }, []),
    })),
    caution: strings,
  }),
};
