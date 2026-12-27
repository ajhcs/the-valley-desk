import {
  array, csv, failure, flag, integer, json, nullable, number, query, rateLimit, record, ref,
  segment, success, text, unavailable,
} from "./shared";

const strings = array(text);
const optionalText = nullable(text);
const dictionary = (additionalProperties: object) => ({ type: "object", additionalProperties });
const counts = dictionary(integer);
const code = { ...text, pattern: "^[A-Za-z0-9][A-Za-z0-9.-]{0,15}$" };
const system = { ...text, pattern: "^[a-zA-Z0-9-]{2,16}$" };
const file = { ...text, pattern: "^[a-f0-9]{16}$" };
const key = { ...text, minLength: 1, maxLength: 200, pattern: "^[^\\x00-\\x1f\\x7f]+$" };
const size = query("size", "Items per page.", { ...integer, minimum: 1, maximum: 100, default: 50 });
const format = query("format", "CSV exports the selected rows without the JSON envelope.", {
  ...text, enum: ["json", "csv"], default: "json",
});
const drug = { ...segment("drug", "Drug set code, case insensitive.", "J9271"), schema: code };
const next = { next_after: optionalText, next: optionalText };
const errors = { 429: rateLimit, 503: unavailable };
const invalid = failure("Invalid parameter or combination of filters.");
const missing = failure("The requested entry is absent from this release.");
const rows = (description: string, schema: object, headers: object = {}) => ({
  description, content: { ...json(schema), ...csv },
  headers: { "Content-Disposition": { description: "Attachment filename when exporting CSV.", schema: text }, ...headers },
});
const ratios = "Ratios divide the amount per billing unit by the Medicare Part B payment limit for the filing quarter. A ratio of 1 equals that limit. Undated filings use the release fallback date.";

export const paths = {
  "/api/data/v1/code-meanings": { get: {
    operationId: "getBillingCodeRelease", summary: "Read the billing code release, supported systems and reference ratios",
    responses: { 200: success("Release metadata and example queries.", ref("BillingRelease")), ...errors },
  } },
  "/api/data/v1/codes": { get: {
    operationId: "listBillingCodes", summary: "List codes in one vocabulary in code order",
    parameters: [
      { ...query("system", "Loaded system from /code-meanings, case insensitive.", system), required: true },
      query("prefix", "Case-insensitive code prefix.", code), query("after", "Exclusive code from next_after.", code), size, format,
    ],
    responses: {
      200: rows("One page. For the next page, follow next in JSON or the next link in CSV.", ref("BillingCodes"), {
        Link: { description: "Next CSV page. Absent on the last page.", schema: text },
        "X-Next-After": { description: "Exclusive code cursor for the next CSV page, if any.", schema: text },
      }),
      400: invalid, ...errors,
    },
  } },
  "/api/data/v1/codes/{system}/{code}": { get: {
    operationId: "getBillingCode", summary: "Look up one code in the hospital filing glossary",
    description: "Validity, public labels and crosswalks depend on the vocabulary. CPT descriptors are omitted. A payment limit alone does not establish inclusion in the drug comparison.",
    parameters: [
      { ...segment("system", "Loaded vocabulary, case insensitive.", "HCPCS"), schema: system },
      { ...segment("code", "Exact code, case insensitive. Preserve leading zeros, dots and hyphens.", "J9271"), schema: code },
    ],
    responses: { 200: success("Code and available evidence.", ref("BillingCodeDetail")), 400: invalid, 404: missing, ...errors },
  } },
  "/api/data/v1/drug-prices": { get: {
    operationId: "listBillingDrugPrices", summary: "Compare drug prices across the region, by county, by file or for selected drugs",
    description: ratios + " Omit filters for the overview or supply exactly one. Regional price figures require three publishers. County medians count publisher names. Grouped medians combine the reviewed pair. Filing medians exclude provider-home-only links.",
    parameters: [
      query("county", "Five-digit regional county FIPS.", { ...text, enum: ["42017", "42029", "42045", "42091", "42101", "34005", "34007", "34015", "34021"] }),
      query("file", "One hospital price file ID.", file),
      query("drugs", "Comma-separated codes, trimmed and uppercased. Keep 1–10 distinct codes in first-seen order. Missing codes are returned separately unless none match (404).", key),
      format,
    ],
    responses: {
      200: rows("CSV lists drugs, county comparisons or drug and file pairs according to the filter.", {
        anyOf: [ref("BillingOverview"), ref("BillingCounty"), ref("BillingFile"), ref("BillingSelection")],
      }),
      400: invalid, 404: missing, ...errors,
    },
  } },
  "/api/data/v1/drug-prices/{drug}": { get: {
    operationId: "getBillingDrugPrices", summary: "Read one drug's quarterly limits and hospital file summaries",
    description: ratios + " Estimated cost uses the median gross charge ratio and hospital drug cost-to-charge ratio. Acquisition costs are unknown.",
    parameters: [drug, format],
    responses: { 200: rows("CSV lists the files for this drug.", ref("BillingDrugPrices")), 400: invalid, 404: missing, ...errors },
  } },
  "/api/data/v1/drug-prices/{drug}/{file}": { get: {
    operationId: "listBillingDrugLines", summary: "Read payer lines for one drug and hospital price file",
    description: ratios + " Up to 500 lines in stored order. Check truncated in JSON. A line can summarize multiple amounts.",
    parameters: [drug, { ...segment("file", "Hospital price file ID.", "02453e4ae051b6ac"), schema: file }, format],
    responses: {
      200: rows("CSV lists payer lines. Use median_ratio for the line median.", ref("BillingLines"), {
        "X-Data-Notice": { description: "Present if the CSV is truncated to the first 500 lines.", schema: text },
      }),
      400: invalid, 404: missing, ...errors,
    },
  } },
  "/api/data/v1/code-context": { get: {
    operationId: "getBillingCodeContext", summary: "Explore the evidence behind code and price comparisons",
    description: "Omit section to discover sections. Choose a section to see its collections, then page a collection or fetch one item by key. The price-files audit preserves captured dates. Use current_files for reviewed dates.",
    parameters: [
      query("section", "Section slug from the index.", { ...text, pattern: "^[a-z0-9][a-z0-9_-]{0,63}$" }),
      query("collection", "Collection in that section.", key), query("key", "Exact item key within a collection.", key),
      query("after", "Exclusive item key from next_after for collection pages.", key), size,
    ],
    responses: {
      200: success("Section index, section description, collection page or single item.", {
        oneOf: [record({ sections: ref("BillingSections"), section: false }, ["sections"]), ref("BillingSection"), ref("BillingContextPage"), ref("BillingContextEntry")],
      }),
      400: invalid, 404: missing, ...errors,
    },
  } },
};

const term = { pkg_qty: text, pkg_size: text, bill_units: text, bill_units_pkg: text, hcpcs_dosage: text, quarters: strings };
const terms = array(record(term, []));
const concept = record({ code: text, title: text });
const rxNorm = array(record({ rxcui: text, name: text, tty: text }, ["rxcui"]));
const pricing = { references: ref("BillingReferences"), band: strings, bands: nullable(ref("BillingBands")) };
const rules = {
  rule: record({ min_drugs: integer, per_unit_slope_at_most: number, stated_slope_at_least: number, undated_day: text }, []),
  plan_groups: nullable(record({ about: text, excluded_from_negotiated: strings, groups: dictionary(text) })),
};
const names = { brand: text, generic: optionalText, rank: integer, awp: flag };
const range = { min_ratio: text, median_ratio: text, max_ratio: text };
const rollup = {
  kinds: dictionary(ref("BillingRollup")), estimated_cost_ratio: optionalText,
};
const filing = {
  file: text, publisher: text, updated: optionalText, price_list: optionalText, county_fips: optionalText,
  counties: nullable(strings), in_region: nullable(flag), outside_county: optionalText, ccn: optionalText, source_sha256: optionalText,
};
const header = {
  ...filing, name: text, display_name: text, filed_as: text, closed: text, limit_quarter: optionalText,
  manual_verdict: optionalText, convention: optionalText, program_340b: ref("Billing340B"),
};
const links = record({ hospital: text, hospital_prices: text });
const drugFiles = array(ref("BillingDrugFile"));
const cost = {
  label: text, drugs: integer, drugs_below_1: integer, drugs_below_asp_0_94: integer, min: text, median: text, max: text,
};
const reason = nullable({ ...text, enum: ["scope_unknown", "no_eligible_line", "below_minimum", "unavailable"] });
const context = { section: text, captured: text, current_files: text, note: text };
const item = { key: text, item: ref("BillingContextItem") };

export const schemas = {
  BillingRelease: record({
    revision: text, loaded: text, counts, counts_by_system: counts, systems: strings, context_sections: ref("BillingSections"),
    notice: text, source: text, page_rows: integer, ...pricing, ...rules,
    endpoints: record({ codes: text, code: text, drug_prices: text, county_drug_prices: text, drug: text, drugs: text, context: text }),
  }, ["revision", "loaded", "endpoints"]),
  BillingCodes: record({ system: text, codes: array(ref("BillingCode")), ...next }),
  BillingCodeDetail: { allOf: [ref("BillingCode"), record({
    system: text, has_drug_prices: { ...flag, const: true },
    listed_hcpcs: { ...strings, description: "Crosswalk targets also present in this release's HCPCS glossary." },
  }, ["system"])] },
  BillingCode: record({
    code: text, system: text, files: integer, occurrence_rows: integer, reported_as: counts, outcomes: counts,
    source: text, sources: strings, added: text, ended: optionalText, in_effect_quarters: strings,
    descriptor: text, short_descriptor: text, rbcs: ref("BillingRbcs"), label: text, label_source: text,
    asp_payment_limits: dictionary(record({ dosage: text, limit: text })), asp_hcpcs: strings,
    crosswalk_ndcs: array(record({ ndc: text, terms })), crosswalk_codes: array(record({ code: text, terms })),
    fda_listed_without_product: flag, fda_product: ref("BillingProduct"), ingredients: rxNorm, rxcui: rxNorm,
    drg: text, severity: integer, severity_label: text, mdc: text, range: text, group: text, apc: text,
    versions: { anyOf: [strings, dictionary(record({ mdc: text, title: text, type: text, weight: text }, []))] },
    calendar_years: dictionary({ anyOf: [array(record({
      effective: text, minimum_coinsurance: text, national_coinsurance: text, payment_rate: text, status_indicator: text,
    }, [])), record({
      arithmetic_mean_los: text, geometric_mean_los: text, low_volume_flag: optionalText, post_acute: flag,
      short_stay_threshold: integer, source: text, special_pay: flag, title: text, weight: text,
    }, [])] }),
    cmg: text, comorbidity_tier: text, setting: text, irf_fiscal_years: dictionary(record({
      average_length_of_stay: integer, description: text, relative_weight: text, source: text, weight_column: text,
    }, [])), periods: array(record({ description: text, from: text, through: optionalText, payment_through: optionalText }, [])),
    description: text, short_description: text, description_history: dictionary(text), fiscal_years: strings,
    first_release: text, last_release: text, billable_latest: flag, billable_by_release: dictionary(flag), valid_not_billable: integer,
    section: concept, table: concept, block: record({ range: text, title: text }), category: concept,
    chapter: record({ number: integer, range: text, title: text }),
  }, ["code"]),
  BillingRbcs: record({ id: text, category: text, family: text, subcategory: text, major: flag }, ["id"]),
  BillingProduct: record({
    id: text, listing: text, proprietaryname: text, nonproprietaryname: text, labelername: text, marketingcategoryname: text,
    active_ingred_unit: text, active_numerator_strength: text, dosageformname: text, routename: text, substancename: text,
  }, ["id"]),
  BillingReferences: dictionary(record({ ratio: text, meaning: text }, ["ratio"])),
  BillingBands: record({ about: text, default: strings, gross: strings }, []),
  BillingLimit: record({
    quarter: text, payment_limit: optionalText, dosage: text, billing_code: text, limit_basis: text,
  }, ["quarter", "payment_limit"]),
  BillingCoinsurance: record({
    quarter: text, per_unit: text, pct: text, deductible: text, deductible_applies: flag, rule: text, dosage: text,
  }, ["quarter"]),
  BillingRegional: record({ publishers: integer, ...range }, ["publishers"]),
  BillingRollup: record({ lines: integer, amounts: integer, min_ratio: text, median_of_line_medians: text, max_ratio: text }),
  Billing340B: {
    ...text, enum: ["participating", "future", "ended", "none", "outside_region", "unmapped"],
    description: "OPAIS status by CCN. Missing DSH percentages do not establish participation.",
  },
  BillingDrug: record({
    code: text, ...names, billing_codes: strings, cms_asterisk: flag, spending_2024: text, cumulative_share: text,
    successor_evidence: nullable(record({ new_added: text, old_terminated: text, source: text, successor: text })),
    system: optionalText, descriptor: optionalText, rbcs: nullable(ref("BillingRbcs")), price_files: integer,
    in_price_files: record({ files: nullable(integer), rows: nullable(integer), reported_as: nullable(counts) }),
    in_effect_quarters: strings, latest_limit: nullable(ref("BillingLimit")), limits_by_quarter: array(ref("BillingLimit")),
    coinsurance: nullable(ref("BillingCoinsurance")), coinsurance_by_quarter: array(ref("BillingCoinsurance")),
    ndcs: array(record({ ndc: text, files: integer, billing_code: text, ...term }, ["ndc"])),
    amounts: nullable(counts),
    regional: nullable(record({
      limit_basis: strings, cash: ref("BillingRegional"), gross: ref("BillingRegional"), negotiated: ref("BillingRegional"),
      negotiated_other: ref("BillingRegional"), negotiated_medicare: ref("BillingRegional"), negotiated_medicaid: ref("BillingRegional"),
      negotiated_self_pay: ref("BillingRegional"), negotiated_supplement: ref("BillingRegional"),
      negotiated_military: ref("BillingRegional"), negotiated_unknown: ref("BillingRegional"),
    }, [])),
  }, ["code"]),
  BillingDrugFile: record({
    ...header, drug: text, ...rollup, links: record({ hospital: text, hospital_prices: text, lines: text }),
  }, ["drug"]),
  BillingDrugPrices: record({ drug: ref("BillingDrug"), files: drugFiles, ...pricing }, ["drug", "files"]),
  BillingSelection: record({
    drugs: array({ allOf: [ref("BillingDrug"), record({ files: drugFiles })] }), missing: strings, ...pricing,
  }, ["drugs", "missing"]),
  BillingFile: record({
    ...header, ...pricing, links, ccn_basis: text,
    convention: record({
      decision: optionalText, drugs_tested: nullable(integer), manual_check: record({
        label: text, verdict: text, drugs_with_clear_reading: integer, drugs_listed: integer,
      }, []),
    }, []),
    program_340b: record({
      status: ref("Billing340B"), entity_id: optionalText, sites: nullable(counts),
      dsh_pct: nullable(number), dsh_period_end: optionalText,
    }, ["status"]),
    drug_ccr: nullable(record({ value: optionalText, fiscal_year_end: text })),
    quality: nullable(record({ stars: nullable(integer), op_35_adm: nullable(record({
      rate_per_100: nullable(number), compared_to_national: optionalText, national_rate_per_100: nullable(number), period_end: optionalText,
    })) })),
    shared_drugs: nullable(record({ plan_group: text, listed: integer, with_three_publishers: integer })),
    estimated_cost: nullable(record(cost, [])), estimated_cost_reason: optionalText,
    drugs: array(record({ drug: text, ...names, ...rollup, file: text }, ["drug"])),
  }, ["file", "drugs", "links"]),
  BillingLines: record({
    ...header, drug: text, ...names, ...rollup, links, references: ref("BillingReferences"),
    latest_limit: nullable(ref("BillingLimit")), limit_used: nullable(ref("BillingLimit")),
    lines: { ...array(ref("BillingLine")), maxItems: 500 }, truncated: flag,
  }, ["drug", "file", "lines", "truncated", "links"]),
  BillingLine: record({
    payer: optionalText, plan: optionalText,
    plan_type: nullable({ ...text, enum: ["other", "medicare", "medicaid", "self_pay", "supplement", "military", "unknown"] }),
    plan_group: nullable({
      ...text, enum: ["commercial_other", "medicare", "medicaid", "self_pay_supplemental", "unknown"],
      description: "Pooled negotiated medians include unknown plan types and exclude self_pay_supplemental lines, including Medigap, military, VA and other federal programs.",
    }),
    kind: { ...text, enum: ["cash", "gross", "negotiated"] }, amounts: integer, ...range, seq: integer,
  }, []),
  BillingOverview: record({
    ...pricing, ...rules, about: text, quarters: strings,
    figures: record({
      drugs: integer, spending_share: optionalText, drugs_with_negotiated: integer, drugs_with_ratio: integer,
      negotiated_median_drug: optionalText, negotiated_below_1: strings, minimum_publishers: integer,
      files: integer, files_with_ratios: integer, price_lists: integer, payer_lines: integer,
      limit_index: record({ quarters: strings, index: strings, drugs: integer, change: optionalText, about: text }),
    }, []),
    estimated_cost: record({ ...cost, hospitals: integer, drug_ccr_median: text, drug_ccr_min: text, drug_ccr_max: text }, []),
    drugs: array(ref("BillingOverviewDrug")),
    files: array(record({
      file: text, display_name: text, ccn: optionalText, county_fips: optionalText, counties: strings, closed: text, program_340b: ref("Billing340B"),
    }, ["file"])),
    by_county: dictionary(record({
      name: text, state: text, files: integer, negotiated: dictionary(record({ median: optionalText, publishers: integer })),
    }, ["negotiated"])),
  }, ["drugs"]),
  BillingOverviewDrug: record({
    code: text, ...names, spending_2024: text, price_files: integer, limit: text, dosage: text, limit_quarter: text,
    neg_min: text, neg_median: text, neg_max: text, neg_publishers: integer,
    commercial_median: text, commercial_publishers: integer, medicare_median: text, medicare_publishers: integer,
    medicaid_median: text, medicaid_publishers: integer, cash_min: text, cash_median: text, cash_max: text, cash_publishers: integer,
    gross_min: text, gross_median: text, gross_max: text, gross_publishers: integer,
    cost_min: text, cost_median: text, cost_max: text, cost_hospitals: integer,
  }, ["code"]),
  BillingCounty: record({
    revision: text, county: text, method: text, references: ref("BillingReferences"),
    comparisons: array(ref("BillingComparison")), files: array(ref("BillingFiling")),
    review: record({ files: strings, date: text, matched_rows: integer, status: text, source: text }),
  }, ["revision", "county", "method", "comparisons"]),
  // Grouping reflects the dated identity review. The filing calculation excludes provider-home-only links.
  BillingComparison: record({
    county: text, code: text, brand: text, publisher_names: nullable(integer), median: optionalText, reason,
    grouped_publishers: nullable(integer), grouped_median: optionalText, grouped_reason: reason,
    filing_publishers: nullable(integer), filing_median: optionalText, filing_reason: reason,
    eligible_files: strings, distinct_lists: integer, provider_home_only: strings, review_date: optionalText,
  }, ["county", "code", "publisher_names", "median", "reason", "grouped_publishers", "grouped_median", "grouped_reason",
    "filing_publishers", "filing_median", "filing_reason"]),
  BillingFiling: record({
    ...filing, publisher_key: text, publisher_key_date: optionalText, identity_review: text, review_date: optionalText, source: text,
    membership: { ...text, enum: ["outside_region", "filing", "provider_home_only", "home_scope_unknown", "other_county"] },
  }, ["file", "publisher", "membership", "publisher_key", "identity_review", "source"]),
  BillingSections: dictionary(record({ collections: counts, about: optionalText }, ["collections"])),
  BillingSection: record({
    ...context, collection: false, collections: counts, source_path: text, about: optionalText, retrieved: text, totals: counts, by_outcome: counts,
    by_system: dictionary(record({ occurrences: integer, rows: integer, outcomes: counts, outcome_rows: counts, distinct_codes: counts }, [])),
    drugs: record({ columns: strings, rows: array(array(nullable({ anyOf: [text, number, flag] }))) }),
    county_columns: strings, amounts: integer, amounts_without_ratio_by_reason: counts,
  }, ["section"]),
  BillingContextPage: record({ ...context, collection: text, items: array(record(item)), ...next },
    ["section", "collection", "items", "next", "next_after"]),
  BillingContextEntry: record({ ...context, collection: text, ...item }, ["section", "collection", "key", "item"]),
  BillingContextItem: {
    description: "Source fields depend on the section and collection. A split_into pointer names a child collection.",
    anyOf: [
      record({ split_into: text, parts: integer }),
      record({ id: text, sha256: text, updated: optionalText, publisher: text, name: text }, ["id", "sha256"]),
      record({ fips: text, county: text, state: text, acs_2020_2024: dictionary(record({
        lines: strings, moe_90: nullable(number), source: text, universe: text, value: nullable(number),
      }, [])) }, ["fips"]),
      record({ geo: text, year: integer, billing_code: text, drug: text, services: number, allowed: number, payment: number, standardized: number },
        ["geo", "year", "billing_code"]),
      array(record({
        count: nullable(integer), counties_suppressed: strings, crude_rate: nullable(number), event: text,
        period: text, person_years: nullable(integer), site: text,
      }, ["event", "period", "site"])),
      array(record({ county: text, measure: text, source: text, value_type: text, year: text })),
      { type: "object", description: "Other source records use the fields of the selected collection.", additionalProperties: true },
      strings, text, number, flag, { type: "null" },
    ],
  },
};
