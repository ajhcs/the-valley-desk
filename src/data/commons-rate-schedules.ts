import { count, externalLink, html } from "../ingest/public-directory-ui";
import type { CommonsDb } from "./commons";
import release from "../../scripts/regional-data/hospital-payers/published-schedules.json" with { type: "json" };

export const rateSchedulesRoute = "/hospital-rate-schedules";
export const rateSchedulesView = "rate-schedules";
export const rateSchedulesPath = "/discover/data?view=" + rateSchedulesView;
const api = "/api/data/v1" + rateSchedulesRoute;
const labels = {
  exact: "Exact dollar agreement",
  fixed_offset: "Recurring dollar gap",
  flat_rate: "Repeated payer amount",
  unexplained: "Exceptions",
};
const reasons = {
  different_payment_units: "Different payment units",
  multiple_posted_amounts: "Multiple posted amounts",
  other_difference: "Other dollar difference",
};
const groupLabel = (kind: string) => labels[kind as keyof typeof labels];
const reasonLabel = (reason?: string) => reasons[reason as keyof typeof reasons];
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

/** A schedule leaves the Commons when the exact indexed hospital record changes or goes on hold. */
export async function publishedRateSchedules(db: CommonsDb) {
  const decisions = await Promise.all(release.schedules.map(async (schedule) => {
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

  const current = params.get("relationship") || "unexplained";
  const entered = params.get("code")?.trim() ?? "";
  const groups = schedule.relationships.filter((group) => group.count > 0);
  if ((current !== "all" && !groups.some((group) => group.kind === current)) || (entered && !/^\d{1,3}$/.test(entered))) {
    return { status: 400, title, content: `<h1>${title}</h1><p>Choose a relationship or enter a one- to three-digit MS-DRG code. <a href="${rateSchedulesPath}">Return to the comparison</a>.</p>` };
  }
  const selected = entered || current === "all" ? groups : groups.filter((group) => group.kind === current);
  const rows = selected.flatMap((group) => group.codes.map((row) => ({ ...row, kind: group.kind })))
    .filter((row) => !entered || row.code === "MS-DRG:" + Number(entered))
    .sort((a, b) => Number(a.code.split(":")[1]) - Number(b.code.split(":")[1]));
  const offset = groups.find((group) => group.kind === "fixed_offset")?.count ?? 0;
  const offsetLabel = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(schedule.offset_dollars);
  const source = schedule.hospital_source;
  const payer = schedule.payer_source;
  const qcc = schedule.id === jeffersonQccCheck.scheduleId
    && source.sha256 === jeffersonQccCheck.hospitalSha256
    && payer.sha256 === jeffersonQccCheck.originalPayerSha256
    && payer.group_id === jeffersonQccCheck.originalGroupId ? jeffersonQccCheck : undefined;
  return {
    status: 200, title,
    content: `<header class="commons-title rate-schedule-title"><p><a href="/discover/data?view=prices">Hospital prices</a></p><h1>${title}</h1>
      <p>${html(schedule.hospital)} · ${html(schedule.payer)}</p></header>
      <section class="rate-schedule-summary" aria-labelledby="rate-schedule-finding">
        <h2 id="rate-schedule-finding">${count(offset)} of ${count(schedule.shared_codes)} shared codes were about ${html(offsetLabel)} higher in the payer file</h2>
        <p>${count(schedule.offset_within_ten_cents)} were within ten cents of that gap. Its cause remains unverified.</p>
      </section>
      <section class="rate-schedule-codes" aria-labelledby="rate-schedule-codes-title"><h2 id="rate-schedule-codes-title">Compare shared MS-DRGs</h2>
        <nav class="comparison-menu" aria-label="Code relationships">
          ${[...groups.map(({ kind, count: n }) => [kind, groupLabel(kind), n] as const), ["all", "All shared codes", schedule.shared_codes] as const]
            .map(([kind, label, n]) => `<a href="${html(facet(kind))}"${!entered && current === kind ? ' aria-current="page"' : ""}>${html(label)} <strong>${count(n)}</strong></a>`).join("")}</nav>
        <form class="rate-schedule-search" action="/discover/data" method="get" role="search">
          <input type="hidden" name="view" value="${rateSchedulesView}"><label for="rate-code">MS-DRG code</label>
          <input id="rate-code" name="code" type="search" inputmode="numeric" maxlength="3" value="${html(entered)}" placeholder="470" required>
          <button type="submit" class="button primary">Find code</button>${entered ? ` <a href="${rateSchedulesPath}">Clear</a>` : ""}</form>
        ${rows.length ? `<table class="data-table"><thead><tr><th scope="col">MS-DRG</th><th scope="col">Relationship</th><th scope="col">Reason</th></tr></thead>
          <tbody>${rows.map((row) => `<tr><th scope="row">${html(row.code.split(":")[1]?.padStart(3, "0") ?? "")}</th>
            <td>${html(groupLabel(row.kind))}</td><td>${html(reasonLabel("reason" in row ? row.reason : undefined) ?? "—")}</td></tr>`).join("")}</tbody></table>`
          : `<p>That code is outside the ${count(schedule.shared_codes)} codes shared by these schedules.</p>`}
      </section>
      <details class="commons-disclosure" open><summary>Sources and scope</summary>
        <dl class="rate-schedule-sources">
          <dt>Hospital file</dt><dd>${externalLink(source.publisher_page, "Jefferson Health price transparency")} · ${html(source.date)} · ${html(schedule.hospital_plan)} · ${count(schedule.hospital_codes)} codes</dd>
          <dt>Payer file</dt><dd>${externalLink(payer.index_url, "December BlueCard file index")} · ${html(payer.date)} · provider group ${payer.group_id} · ${count(schedule.payer_codes)} codes<br>
            Network label as reported: ${html(payer.network_label)}</dd>
          ${qcc ? `<dt>QCC comparison</dt><dd>${externalLink(qcc.fileUrl, "QCC in-network file")} · ${html(qcc.date)} · provider group ${qcc.groupId} · ${externalLink(qcc.indexUrl, "Lower Merion Personal Choice index")}</dd>` : ""}
        </dl>
        <p>The recurring gap counts codes with one posted dollar amount per source whose differences round to the same whole dollar. Pricing similarities leave the network assignment and contract terms unverified.</p>
        <p>The table uses an Independence in-network file posted for members of other Blue plans and listed in the Highmark Blue Shield index.</p>
        ${qcc ? `<p>In the separate QCC file, one of four provider groups with Jefferson’s EIN, NPI and the Independence PPO label showed the same recurring gap on ${count(qcc.recurringCodes)} of ${count(qcc.sharedCodes)} shared codes. Which group serves the hospital plan remains unverified.</p>` : ""}
        <p><a href="${api}">Download schedule evidence (JSON)</a></p>
      </details>`,
  };
}
