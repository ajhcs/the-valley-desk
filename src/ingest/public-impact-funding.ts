import impact from "../content/impact.json";
import { impactPath, supportOpen, supportPath } from "./public-support-data";
import { counties } from "./public-directory-data";
import type { Totals } from "./public-impact-data";

/** Public aggregate, in USD cents. Hosting costs are before applied credits. Cash is
 * net of refunds and fees in the month received, including annual/one-time gifts. */
export type FundingMonth = {
  month: string;
  hostingCents: number;
  individualsCents: number;
  institutionsCents: number;
  creditsCents: number;
};

export const money = (cents: number) => (cents / 100).toLocaleString("en-US", {
  style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0,
});

export function fundingSummary(input: FundingMonth | null = impact.funding, now = new Date()) {
  if (!input || !/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month) || input.month >= now.toISOString().slice(0, 7)) return;
  const { hostingCents: expenses, individualsCents: individual, institutionsCents: institution, creditsCents: credits } = input;
  if (![expenses, individual, institution, credits].every(n => Number.isSafeInteger(n) && n >= 0) ||
    expenses === 0 || credits > expenses) return;
  const total = individual + institution + credits;
  if (!Number.isSafeInteger(total)) return;
  return {
    month: new Date(input.month + "-01T00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" }),
    expenses, individual, institution, credits, covered: Math.min(total, expenses),
    gap: Math.max(0, expenses - total), excess: Math.max(0, total - expenses),
    percent: total >= expenses ? "100.0" : Math.min(99.9, 100 * total / expenses).toFixed(1),
  };
}

export const statRow = (label: string, value: string) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;

function hostingEstimate() {
  const { hostingPerDayCents, asOf } = impact.estimate;
  return {
    daily: money(hostingPerDayCents),
    thirtyDays: money(hostingPerDayCents * 30),
    basis: new Date(asOf + "T00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
  };
}

export function supportCosts() {
  const data = fundingSummary();
  const link = (text: string) => `<a href="${impactPath}#costs">${text}</a>`;
  if (data) return `In ${data.month}, support and credits covered ${link(`${money(data.covered)} of ${money(data.expenses)} (${data.percent}%)`)} in hosting costs.`;
  const { daily, thirtyDays } = hostingEstimate();
  return `Cloudflare hosting averages ${link(`${daily} a day`)}, or about ${thirtyDays} for 30 days.`;
}

export function fundingDisplay(full: boolean, month: FundingMonth | null = impact.funding, now = new Date()) {
  const data = fundingSummary(month, now);
  if (!data) {
    const { daily, thirtyDays, basis } = hostingEstimate();
    return `<div class="desk-funding">
        <p class="funding-total">Cloudflare hosting averages <strong>${daily} a day</strong>.</p>
        <p>That comes to about ${thirtyDays} for 30 days.</p>
        ${full ? `<p class="impact-note">This ${basis} estimate covers hosting alone. It excludes donated resources and Cole’s unpaid work. We’ll show the share funded once we’ve checked the hosting bill, contributions and credits.</p>` : ""}
      </div>`;
  }
  return `<div class="desk-funding">
      <p class="funding-total"><strong>${money(data.covered)}</strong> of ${money(data.expenses)} in hosting costs covered in ${data.month}</p>
      <div class="funding-meter"><progress value="${data.covered}" max="${data.expenses}" aria-label="Hosting costs covered in ${data.month}"></progress>
      <strong>${data.percent}% funded</strong></div>
      ${full ? `<dl class="impact-rows funding-breakdown">
        ${statRow("Individual contributions", money(data.individual))}
        ${statRow("Institutional contributions", money(data.institution))}
        ${statRow("Infrastructure credits applied", money(data.credits))}
        ${statRow("Remaining need", money(data.gap))}
        ${data.excess ? statRow("Support above costs", money(data.excess)) : ""}
      </dl>
      <p class="impact-note">Cash includes annual and one-time gifts in the month received, less refunds and fees. Applied credits offset the hosting bill separately. Donated services and unpaid work are outside these totals.</p>` :
      `<p class="impact-note">${money(data.gap)} remaining · ${money(data.credits)} covered by hosting credits.</p>`}
    </div>`;
}

export function compactImpact(totals: Totals, short = false) {
  const facts = [
    [totals.publication, "publication"], [totals.study, "clinical study"],
    [short && totals.publication ? undefined : totals.project, "software project"],
    [short ? undefined : totals.dataset, "research dataset"], [counties.length, "county"],
  ] as const;
  return `<div class="impact-brief">
      <ul>${facts.filter(([n]) => n !== undefined).map(([n, label]) =>
        `<li><strong>${n!.toLocaleString("en-US")}</strong> ${n === 1 ? label : label.endsWith("y") ? label.slice(0, -1) + "ies" : label + "s"}</li>`).join("")}</ul>
      <a href="${impactPath}">Impact &amp; Sustainability</a>
    </div>`;
}

export function homeImpact(totals: Totals) {
  return `<section class="home-impact" aria-labelledby="home-impact-title">
    ${compactImpact(totals)}
    ${supportOpen() ? `<div class="impact-pair">
      <div><h2 id="home-impact-title">Help keep The Valley Desk open to everyone</h2>
      <p>Your support helps us check listings, maintain public data and process hospital price files across the Delaware Valley.</p></div>
      <div>${fundingDisplay(false)}<a class="impact-detail" href="${impactPath}#costs">How we calculate costs</a></div>
    </div>
    <div class="support-actions"><a class="button primary" href="${supportPath}#friend">Support for $3/month</a>
      <a href="${supportPath}#once">Make a one-time contribution</a>
      <a href="${supportPath}#institutions">Become an institutional partner</a></div>` :
      '<h2 class="sr-only" id="home-impact-title">The Valley Desk by the numbers</h2>'}
  </section>`;
}
