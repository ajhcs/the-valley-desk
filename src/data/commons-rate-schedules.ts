import { count, externalLink, html } from "../ingest/public-directory-ui";
import type { CommonsDb } from "./commons";
import release from "../../scripts/regional-data/hospital-payers/published-schedules.json" with { type: "json" };
import titles from "../../scripts/regional-data/hospital-payers/schedule-titles.json" with { type: "json" };
import { publicIndexTitle } from "./commons-code-concepts";

function stayTitle(key: string) {
  const code = key.split(":")[1]!.padStart(3, "0");
  return titles[code as keyof typeof titles];
}

function stayName(key: string) {
  const code = key.split(":")[1]!.padStart(3, "0");
  const title = stayTitle(key);
  return `<a href="/discover/data?view=codes&amp;system=MS-DRG&amp;code=${encodeURIComponent(code)}">${title ? html(publicIndexTitle("MS-DRG", title.title)) : "Look up this billing group"}</a>${
    title && title.year !== 2026 ? `<span>CMS fiscal year ${title.year} definition</span>` : ""}`;
}

export const rateSchedulesRoute = "/hospital-rate-schedules";
export const rateSchedulesView = "rate-schedules";
export const rateSchedulesPath = "/discover/data?view=" + rateSchedulesView;
const api = "/api/data/v1" + rateSchedulesRoute;
const labels = {
  exact: "Exact dollar agreement",
  fixed_offset: "Recurring dollar gap",
  fixed_ratio: "Recurring ratio",
  flat_rate: "Repeated payer amount",
  unexplained: "Exceptions",
};
const ratioBasisCopy = {
  exact_source_precision: "The recurring ratio groups codes with the same payer-to-hospital ratio at source precision.",
  posted_case_three_decimals: "Payer-to-hospital ratios are rounded to three decimal places. The case payment unit remains an assumption.",
};
const reasons = {
  different_payment_units: "Different payment units",
  multiple_posted_amounts: "Multiple posted amounts",
  other_difference: "Other dollar difference",
};
const groupLabel = (kind: string) => labels[kind as keyof typeof labels];
const reasonLabel = (reason?: string) => reasons[reason as keyof typeof reasons];
type ReleaseSchedule = (typeof release.schedules)[number];
type Schedule = Omit<ReleaseSchedule, "relationships" | "payer_source" | "offset_dollars" | "offset_within_ten_cents"> & {
  relationships: { kind: string; count: number; codes: { code: string; reason?: string }[]; ratio_basis?: string }[];
  payer_source: Omit<ReleaseSchedule["payer_source"], "group_id"> & { group_id: number | string };
  offset_dollars?: number;
  offset_within_ten_cents?: number;
};

function validProviderGroup(value: unknown) {
  return typeof value === "number" ? Number.isSafeInteger(value) && value >= 0
    : typeof value === "string" && /^(?:0|[1-9][0-9]*)$/.test(value);
}

const jeffersonQccCheck = {
  scheduleId: "jefferson-independence-ppo-2026-12",
  hospitalSha256: "d2affc4d10ee3f723756c600b664cbae9090ee558f95a07087e4bc423c4740c5",
  originalPayerSha256: "f668cdc93adf04bea482e952554dfa9f8d6a19fec24c18b80ff340417fd398b6",
  originalGroupId: 362779,
  indexUrl: "https://storage.googleapis.com/ihg-dart-edw-mrf-prod-public/qcc/2026-11-01_45584_index.json",
  fileUrl: "https://storage.googleapis.com/ihg-dart-edw-mrf-prod-public/qcc/2026-10-31_QCCMRF1.json.gz",
  date: "2026-10-31",
  groupId: 362779,
  recurringCodes: 202,
  sharedCodes: 239,
};

function isOriginalJeffersonComparison(schedule: Schedule) {
  return schedule.id === jeffersonQccCheck.scheduleId
    && schedule.hospital_source?.sha256 === jeffersonQccCheck.hospitalSha256
    && schedule.payer_source?.sha256 === jeffersonQccCheck.originalPayerSha256
    && String(schedule.payer_source?.group_id) === String(jeffersonQccCheck.originalGroupId);
}

/** A schedule leaves the Commons when the exact indexed hospital record changes or goes on hold. */
export async function publishedRateSchedules(db: CommonsDb) {
  const decisions = await Promise.all(release.schedules.map(async (schedule: Schedule) => {
    if (!validProviderGroup(schedule.payer_source?.group_id)
        || (schedule.offset_dollars !== undefined && !isOriginalJeffersonComparison(schedule))
        || schedule.relationships.some(
      (group) => group.kind === "fixed_ratio" && !Object.hasOwn(ratioBasisCopy, group.ratio_basis ?? ""),
    )) return false;
    const source = schedule.hospital_source;
    const { results } = await db.prepare(`SELECT 1 AS available FROM commons_records r
      JOIN commons_sources s USING (track,source_id)
      WHERE r.track='hospital-prices' AND r.source_id=? AND r.id=? AND r.record_type='hospital-price-file'
        AND r.status='reported' AND s.active=1
        AND json_extract(r.fields,'$.sha256')=?
        AND json_extract(r.fields,'$.full_price_status')='indexed'`)
      .bind(source.source_id, source.record_id, source.sha256).all<{ available: number }>();
    return results.length > 0;
  }));
  return { version: release.version, schedules: release.schedules.filter((_, i) => decisions[i]) };
}

/** Whether to link the view. Asks the database only when a schedule's source is among the loaded sources. */
export async function hasPublishedRateSchedules(db: CommonsDb, sources: { source_id: string }[]) {
  if (!release.schedules.some((schedule) => sources.some((s) => s.source_id === schedule.hospital_source.source_id))) return false;
  return (await publishedRateSchedules(db)).schedules.length > 0;
}

function facet(kind: string) {
  return rateSchedulesPath + "&relationship=" + encodeURIComponent(kind);
}

export async function hospitalRateSchedulesView(db: CommonsDb, params: URLSearchParams) {
  const title = "Inpatient rate schedules";
  const { schedules: [schedule] } = await publishedRateSchedules(db);
  if (!schedule) return {
    status: 404, title, content: `<h1>${title}</h1><p>There is currently no published schedule comparison. <a href="/discover/data?view=prices">Browse hospital price files</a>.</p>`,
  };
  return renderRateSchedule(schedule, params);
}

export function renderRateSchedule(schedule: Schedule, params: URLSearchParams) {
  const title = "Inpatient rate schedules";
  const groups = schedule.relationships.filter((group) => group.count > 0);
  const current = params.get("relationship") || "all";
  const entered = params.get("code")?.trim() ?? "";
  const term = params.get("stay")?.trim() ?? "";
  const search = entered || term;
  const words = search.toLowerCase().split(/\s+/);
  if (term.length > 100 || (current !== "all" && !groups.some((group) => group.kind === current)) || (entered && !/^\d{1,3}$/.test(entered))) {
    return { status: 400, title, content: `<h1>${title}</h1><p>Choose a comparison, a stay name or a one- to three-digit MS-DRG code. <a href="${rateSchedulesPath}">Return to the comparison</a>.</p>` };
  }
  const selected = search || current === "all" ? groups : groups.filter((group) => group.kind === current);
  const rows = selected.flatMap((group) => group.codes.map((row) => ({ ...row, kind: group.kind })))
    .filter((row) => {
      if (!search) return true;
      if (/^\d+$/.test(search)) return row.code === "MS-DRG:" + Number(search);
      const name = stayTitle(row.code)?.title;
      if (!name) return false;
      const label = publicIndexTitle("MS-DRG", name).toLowerCase();
      return words.every(word => label.includes(word));
    })
    .sort((a, b) => Number(a.code.split(":")[1]) - Number(b.code.split(":")[1]));
  const offset = groups.find((group) => group.kind === "fixed_offset")?.count ?? 0;
  const ratio = groups.find((group) => group.kind === "fixed_ratio");
  const sharedCodes = `${count(schedule.shared_codes)} shared codes`;
  const ratioFinding = ratio ? `${count(ratio.count)} of ${sharedCodes} showed a recurring ratio` : undefined;
  const qcc = isOriginalJeffersonComparison(schedule) ? jeffersonQccCheck : undefined;
  const offsetDollars = qcc ? schedule.offset_dollars : undefined;
  const offsetLabel = offsetDollars ? new Intl.NumberFormat("en-US", {
    style: "currency", currency: "USD", maximumFractionDigits: 0,
  }).format(Math.abs(offsetDollars)) : undefined;
  const gapFinding = offset && offsetLabel && offsetDollars !== undefined
    ? `For ${count(offset)} of those groups, ${schedule.payer} posted a rate about ${offsetLabel} ${offsetDollars > 0 ? "above" : "below"} the hospital’s rate.`
    : offset ? `${count(offset)} of ${sharedCodes} showed a recurring dollar gap` : "";
  // D169: the rule for "recurring", the exceptions, and the stays named from an older CMS definition.
  const exceptions = groups.find((group) => group.kind === "unexplained")?.count ?? 0;
  const olderNames = new Set(groups.flatMap((group) => group.codes).filter((row) => { const t = stayTitle(row.code); return t && t.year !== 2026; }).map((row) => row.code)).size;
  const ruleLine = [offset ? "A gap counts as recurring when each code’s difference rounds to the same whole dollar." : "",
    exceptions ? `${count(exceptions)} ${exceptions === 1 ? "code is an exception" : "codes are exceptions"} (see Exceptions below).` : "",
    olderNames ? `${count(olderNames)} stay ${olderNames === 1 ? "name comes" : "names come"} from an older CMS definition; each shows its year.` : ""].filter(Boolean).join(" ");
  const ratioExplanation = ratioBasisCopy[ratio?.ratio_basis as keyof typeof ratioBasisCopy];
  const source = schedule.hospital_source;
  const payer = schedule.payer_source;
  return {
    status: 200, title,
    content: `<header class="commons-title rate-schedule-title"><h1>How do the hospital and insurer rates compare?</h1></header>
      <section class="rate-schedule-summary" aria-labelledby="rate-schedule-finding">
        <h2 id="rate-schedule-finding">${html(schedule.hospital)} and ${html(schedule.payer)}</h2>
        <p>Both files list ${count(schedule.shared_codes)} ${schedule.shared_codes === 1 ? "type" : "types"} of inpatient stay.
        ${html(gapFinding)}${ratioFinding ? ` ${html(ratioFinding)}.` : ""}</p>
        <p>The hospital updated its file on ${html(source.date)} and the insurer on ${html(payer.date)}. Each shared billing code counts once, regardless of how many people had that stay. The dates describe the files. Contract dates remain unknown.</p>
        <p>These posted amounts cannot establish a common contract, an actual payment or what a patient would owe.</p>
        ${qcc ? `<p>All 202 recurring differences come from hospital fee schedules. Ten other codes pair a hospital daily rate with an insurer bundle. They remain in the 239 shared codes and outside the recurring count.</p>` : ""}
        ${ruleLine ? `<p>${html(ruleLine)}</p>` : ""}

      </section>
      <section class="rate-schedule-codes" id="schedule-results" aria-labelledby="rate-schedule-codes-title"><h2 id="rate-schedule-codes-title">Find a type of stay</h2>
        <nav class="comparison-menu" aria-label="Code relationships">
          ${[...groups.map(({ kind, count: n }) => [kind, groupLabel(kind), n] as const), ["all", "All stays", schedule.shared_codes] as const]
            .map(([kind, label, n]) => `<a href="${html(facet(kind))}#schedule-results"${!search && current === kind ? ' aria-current="page"' : ""}>${html(label)} <strong>${count(n)}</strong></a>`).join("")}</nav>
        <form class="rate-schedule-search" action="/discover/data#schedule-results" method="get" role="search">
          <input type="hidden" name="view" value="${rateSchedulesView}"><label for="rate-code">Name or MS-DRG</label>
          <input id="rate-code" name="stay" type="search" maxlength="100" value="${html(search)}" placeholder="Hip replacement or 470" required>
          <button type="submit" class="button primary">Search</button>${search ? ` <a href="${rateSchedulesPath}">Clear</a>` : ""}</form>
        <div class="hospital-rate-sources"><p>${externalLink(source.publisher_page, "Hospital file")} (${html(source.date)}) and ${externalLink(payer.index_url, "insurer file")} (${html(payer.date)}). <a href="#schedule-methods">How we checked the rates</a></p></div>
        ${rows.length ? `<table class="data-table"><thead><tr><th scope="col">MS-DRG</th><th scope="col">Hospital stay</th><th scope="col">Posted rates</th></tr></thead>
          <tbody>${rows.map((row) => `<tr><th scope="row">${html(row.code.split(":")[1]?.padStart(3, "0") ?? "")}</th>
            <td>${stayName(row.code)}</td><td>${html(reasonLabel("reason" in row ? row.reason : undefined) ?? groupLabel(row.kind))}</td></tr>`).join("")}</tbody></table>`
          : `<p>${/^\d+$/.test(search) ? "That code is outside the " + count(schedule.shared_codes) + " codes shared by these schedules." : "No matching stay. Try a shorter name or a billing code."}</p>`}
      </section>
      <details class="commons-disclosure" id="schedule-methods"><summary>How we checked the rates</summary>
        <p>Each MS-DRG groups inpatient stays for payment. Names use CMS fiscal year 2026 unless a different year is shown. The published files can still contain older group numbers.</p>
        ${gapFinding && schedule.offset_within_ten_cents !== undefined ? `<p>For ${count(schedule.offset_within_ten_cents)} groups the difference was within ten cents of the recurring gap.</p>` : ""}
        <dl class="rate-schedule-sources">
          <dt>Hospital file</dt><dd>${externalLink(source.publisher_page, qcc ? "Jefferson Health price transparency" : "Hospital price transparency")}<br>${html(source.date)}<br>${html(schedule.hospital_plan)}<br>${count(schedule.hospital_codes)} codes</dd>
          <dt>Payer file</dt><dd>${externalLink(payer.index_url, qcc ? "December BlueCard file index" : "Payer file index")}<br>${html(payer.date)}<br>provider group ${html(String(payer.group_id))}<br>${count(schedule.payer_codes)} codes<br>
            Reported network ${html(payer.network_label)}</dd>
          ${qcc ? `<dt>QCC comparison</dt><dd>${externalLink(qcc.fileUrl, "QCC in-network file")}<br>${html(qcc.date)}<br>provider group ${qcc.groupId}<br>${externalLink(qcc.indexUrl, "Lower Merion Personal Choice index")}</dd>` : ""}
        </dl>
        ${gapFinding ? "<p>The recurring gap counts codes with one posted dollar amount per source whose differences round to the same whole dollar.</p>" : ""}
        ${qcc ? `<p>Subtract the hospital amount from the insurer amount before rounding to the nearest dollar. At the original precision, 79 differences fall within five cents of the recurring gap, 12 within one cent and none match it exactly. The filings do not establish that the bundles cover the same services.</p>` : ""}
        ${ratioExplanation ? `<p>${html(ratioExplanation)}</p>` : ""}
        <p>Pricing similarities leave the network assignment and contract terms unverified.</p>
        ${qcc ? "<p>The table uses an Independence in-network file posted for members of other Blue plans and listed in the Highmark Blue Shield index.</p>" : ""}
        ${qcc ? `<p>In the separate QCC file, one of four provider groups with Jefferson’s EIN, NPI and the Independence PPO label showed the same recurring gap on ${count(qcc.recurringCodes)} of ${count(qcc.sharedCodes)} shared codes. Which group serves the hospital plan remains unverified.</p>` : ""}
        <p><a href="${api}">Download schedule evidence (JSON)</a></p>
      </details>`,
  };
}
