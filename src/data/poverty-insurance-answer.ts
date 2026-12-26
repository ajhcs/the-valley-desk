import data from "../../scripts/regional-data/answers/poverty-insurance/2020-2024/edition.json" with { type: "json" };
import { answerTables } from "./answer-tables";
import type { DataAnswer } from "./commons-answers";
import { html } from "../ingest/public-directory-ui";

const current = "/discover/data/answers/poverty-insurance";
const permanent = current + "/2020-2024";
const base = "/data-answers/poverty-insurance/2020-2024/";
const title = "How many people below the poverty threshold lack health insurance?";
const summary = "The 2020–2024 American Community Survey estimates that 23,551 of 180,993 Philadelphia adults ages 19–64 below the poverty threshold lacked health insurance. Compare counts and shares across nine counties.";
const tables = answerTables({ counties: "County groups", census: "County and tract counts" });
const formats = [["census.sqlite", "SQLite", "application/vnd.sqlite3"]] as const;
const download = (name: string, label: string) => `<a download href="${base}${name}">${label}</a>`;
const ageNames: Record<string, string> = { under19: "Under 19", "19-64": "19–64", "65plus": "65 and older" };
const bands: Record<number, string> = { 2: "Below 100%", 12: "100–137%", 22: "138–199%", 32: "200–399%", 42: "400% or more" };
const counties: Record<string, string> = data.counties;
const name = (code: string) => `${counties[code]}, ${code.startsWith("34") ? "NJ" : "PA"}`;
const count = (value: number) => value.toLocaleString("en-US");
const href = (county: string, age: string) => html(permanent + "?" + new URLSearchParams({ county, age })) + "#selection";
type Group = typeof data.groups[number];
function table(caption: string, groups: Group[], byCounty: boolean, selected: string) {
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="${caption}">
    <table class="data-table"><caption>${caption}</caption><thead><tr><th scope="col">${byCounty ? "County" : "Income relative to poverty threshold"}</th>
    <th scope="col">Uninsured</th><th scope="col">Group size</th><th scope="col">Uninsured share</th></tr></thead>
    <tbody>${groups.map(r => {
      const label = byCounty ? `<a href="${href(r.county_fips, r.age)}">${name(r.county_fips)}</a>` : bands[r.income_line];
      const selectedRow = byCounty ? r.county_fips === selected : r.income_line === 2;
      return `<tr${selectedRow ? ' class="answer-selected"' : ""}><th scope="row">${label}</th>
        <td>${count(r.uninsured)}<small>± ${count(r.uninsured_moe90)}</small></td>
        <td>${count(r.population)}<small>± ${count(r.population_moe90)}</small></td>
        <td>${r.share_pct.toFixed(1)}%<small>± ${r.share_moe90_pp.toFixed(1)} pp</small></td></tr>`;
    }).join("")}</tbody></table></div>`;
}

export const povertyAnswer: DataAnswer = {
  table: "counties.csv",
  keywords: ["ACS American Community Survey uninsured health insurance coverage income adults age ages county PA NJ",
    ...Object.entries(counties).flat(), ...Object.values(ageNames)].join(" "),
  current, permanent, title, summary, editionLabel: "2020–2024 edition",
  evidence: [{ edition: "2020-2024", summary, scope: "Nine counties. Civilian noninstitutionalized population with known poverty status. Five-year survey estimates with 90% margins of error.",
    source: { name: "U.S. Census Bureau, ACS table C27016", url: "https://api.census.gov/data/2024/acs/acs5/groups/C27016.html" }, files: ["source.json", "counties.csv", "census.csv", "census.sqlite", "query.sql", "reproduce.zip", "SHA256SUMS.txt", ...tables.additional] }],
  matches: path => path === current || path === permanent,
  render({ searchParams: params, origin }) {
    const county = params.get("county") ?? "42101";
    const age = params.get("age") ?? "19-64";
    if ([...params.keys()].some(key => !["county", "age"].includes(key) && !key.startsWith("utm_"))) return null;
    if (!Object.hasOwn(counties, county) || !Object.hasOwn(ageNames, age) ||
        ["county", "age"].some(key => params.getAll(key).length > 1)) return null;
    const groups = data.groups.filter(r => r.age === age);
    const local = groups.filter(r => r.county_fips === county);
    const below = groups.filter(r => r.income_line === 2);
    const row = local.find(r => r.income_line === 2)!;
    const ages = ageNames[age]!;
    const line = ({ under19: "003", "19-64": "006", "65plus": "009" } as Record<string, string>)[age]!;
    const screen = data.source.adult_below_tract_screen;
    const content = `<nav class="answer-links"><a href="/discover/data/answers">All answers</a><a href="#downloads">Downloads</a><a href="#source">Sources</a></nav>
      <h1>${title}</h1>
      <p>American Community Survey · <a href="${permanent}">2020–2024 five-year estimate</a> · Checked December 25, 2026</p>
      <section id="selection" class="joint-answer">
        <h2>${name(county)} · ${age === "under19" ? "Under 19" : "Ages " + ages}</h2>
        <p class="answer-value"><strong>${count(row.uninsured)}</strong> of ${count(row.population)} people below poverty lacked insurance (${row.share_pct.toFixed(1)}%).</p>
        <p>The 90% margins of error are ±${count(row.uninsured_moe90)} uninsured people, ±${count(row.population_moe90)} people in the group and approximately ±${row.share_moe90_pp.toFixed(1)} percentage points for the share.</p>
        <form method="get" action="${permanent}#selection" class="answer-lookup">
          <label>County<select name="county">${Object.keys(counties).map(c => `<option value="${c}"${c === county ? " selected" : ""}>${name(c)}</option>`).join("")}</select></label>
          <label>Age<select name="age">${Object.entries(ageNames).map(([key,label]) => `<option value="${key}"${key === age ? " selected" : ""}>${label}</option>`).join("")}</select></label>
          <button type="submit" class="button primary">Show estimates</button>
        </form>
        <p><a href="${href(county, age)}">Permanent link to this selection</a> · FIPS ${county} · C27016 lines ${line} and ${String(Number(line)+2).padStart(3,"0")}</p>
        <p>Census counts civilians outside institutions whose poverty status was determined. Income covers the previous 12 months. Insurance status is measured at interview. These estimates cannot establish program eligibility or clinic demand.</p>
        <p>Each ± value gives a 90% margin of error. Count margins come from Census. Share margins are approximate and measured in percentage points (pp).</p>
        ${table(`${name(county)} · ${age === "under19" ? "Under 19" : "Ages " + ages} by income`, local, false, county)}
        ${county === "42101" && age === "19-64" ? '<p>Philadelphia’s 200–399% income group had a lower estimated uninsured share (11.0%) but more uninsured adults (29,848) than the group below poverty. The two measures answer different questions about the scale and concentration of need.</p>' : ""}
        ${table(`Below poverty · ${age === "under19" ? "Under 19" : "Ages " + ages} across the nine counties`, below, true, county)}
        <p>Differences between groups have not been tested. The Census table measures the overlap directly. Multiplying separate poverty and insurance percentages cannot recover it.</p>
      </section>
      <section id="downloads"><h2>Query the county data</h2>
        <p>All 135 groups have published counts and margins across nine counties, three age groups and five income bands. No counts are missing or suppressed. A published zero remains an estimate of zero. Keep county FIPS codes as text.</p>
        <p>The complete table has 51 count and margin pairs per geography. Filter by county or tract before analysis. County totals overlap their tracts. Keep tract estimates for inspection because many are too imprecise for comparisons.</p>
        ${tables.downloads(base)}
        <nav class="answer-links">${formats.map(([file,label]) => download(file, label)).join("")}
          ${download("query.sql","SQLite queries")}${download("source.json","Source record")}${download("reproduce.zip","Census rows, definitions and checks (ZIP)")}${download("SHA256SUMS.txt","Original release checksums")}</nav>
        <details class="methods"><summary>How we calculated margins and checked tract precision</summary>
          <p>For the uninsured share, divide the uninsured count by the population in the same age and income group. Let p be that fraction, Mn the numerator margin and Md the denominator margin. The approximate margin in percentage points is 100 × √(Mn² − p²Md²) divided by the population. Add the terms inside the square root when their difference is nonpositive or the counts are equal.</p>
          <p>For ages 19–64 below poverty, ${screen.zero_den} tracts had a zero denominator, which leaves the share undefined. Another ${screen.under100} had 1–99 people in the group. Of the remaining ${screen.wide + screen.passes}, ${screen.wide} had margins over ten percentage points. Only ${screen.passes} of 1,449 tracts passed both Desk checks. The ZIP retains the source rows for inspection. We withhold tract comparisons.</p>
          <p><a href="https://www2.census.gov/programs-surveys/acs/tech_docs/statistical_testing/2024_Instructions_for_Stat_Testing_ACS.pdf#page=3">Census proportion guidance</a> · <a href="https://www2.census.gov/programs-surveys/acs/tech_docs/accuracy/MultiyearACSAccuracyofData2024.pdf">Accuracy and small estimates</a></p>
        </details>
      </section>
      <section id="source"><h2>Sources and corrections</h2>
        <p>${html(data.source.notice)} <a href="https://api.census.gov/data/2024/acs/acs5/groups/C27016.html">Table C27016</a>, 2020–2024 five-year estimates.</p>
        <p><a href="${data.source.url}">National summary file (108 MB)</a> · <a href="${data.source.shell_url}">Census definitions</a> · <a href="https://www.census.gov/programs-surveys/sahie/technical-documentation/model-input-data/acs.html">Insurance timing</a></p>
        <p>Corrections · None recorded for this edition.</p>
      </section>`;
    return { content, canonical: permanent, schema: {
      "@type": "Dataset", "@id": origin + permanent + "#dataset", url: origin + permanent,
      name: "Health insurance by income relative to poverty and age in nine Delaware Valley counties",
      description: summary, creator: { "@type": "Organization", name: "The Valley Desk" },
      temporalCoverage: "2020/2024", version: "2020–2024", isBasedOn: data.source.url,
      citation: "U.S. Census Bureau, American Community Survey 2020–2024 five-year estimates, C27016.",
      isAccessibleForFree: true,
      spatialCoverage: Object.keys(counties).map(code => ({ "@type": "Place", name: name(code), identifier: code })),
      distribution: [...tables.formats, ...formats].map(([file,label,encodingFormat]) => ({ "@type": "DataDownload", name: label, contentUrl: origin + base + file, encodingFormat })),
    } };
  },
};
