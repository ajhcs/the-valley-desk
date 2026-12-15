import { directoryCatalog } from "./public-directory-data";
import { renderDirectoryPage, type DirectoryNav } from "./public-directory-page";
import { html } from "./public-directory-ui";
import { directGift, impactPath, supportData, supportPath, type SupportData } from "./public-support-data";
import { compactImpact, money, supportCosts } from "./public-impact-funding";
import type { Totals } from "./public-impact-data";
import { charge, contactLink, founder, individual, institutional, suggested, type Offer } from "./support-offers";

export { supportOpen, supportPath } from "./public-support-data";

type Options = { enabled?: boolean; testMode?: boolean; totals?: Totals };
const title = "Keep The Valley Desk open to everyone";
const summary = "Help us index regional research, check public datasets and process hospital price files.";
const action = "/support/checkout";

function hidden(plan: string) {
  return `<input type="hidden" name="ref" value="${crypto.randomUUID()}"><input type="hidden" name="plan" value="${plan}">`;
}

function choice(offer: Offer, data: SupportData, enabled: boolean) {
  const recurring = offer.interval !== "once";
  const classes = offer.id === "friend-month" ? "button primary" : "button secondary";
  const amount = money(offer.cents);
  const label = recurring ? amount + (offer.who === "institution" ? "/year" : "") : amount + " once";
  const terms = charge(offer);
  const link = !enabled && !recurring && directGift(data, offer.who === "person" ? "personFounder" : "institutionFounder", offer.cents);
  if (link) return `<a href="${html(link)}" class="${classes}" rel="noopener" aria-label="${offer.name} · ${terms} on Stripe">${label}</a>`;
  const purpose = enabled ? "Continue to Stripe" : "Request a payment link";
  const period = recurring && offer.who === "person" ? `<span class="plan-period"> per ${offer.interval}</span>` : "";
  return `<form method="post" action="${action}">${hidden(offer.id)}
      <button class="${classes}" type="submit" aria-label="${offer.name} · ${terms} · ${purpose}"${offer.id === "friend-month" ? ' id="friend"' : ""}>${label}${period}</button></form>`;
}

function oneTime(data: SupportData, enabled: boolean) {
  const buttons = suggested.map(dollars => {
    const cents = dollars * 100;
    const link = !enabled && directGift(data, "personYear", cents);
    return link ? `<a class="button secondary" href="${html(link)}" rel="noopener" aria-label="Give ${money(cents)} once on Stripe">${money(cents)}</a>` :
      `<button type="submit" class="button secondary" name="amount" value="${dollars}" aria-label="${enabled ? "Give" : "Request a link for"} ${money(cents)} once">${money(cents)}</button>`;
  }).join("");
  return `<section id="once" aria-labelledby="once-title">
    <h3 id="once-title">Give once</h3>
    <p class="impact-note">${enabled ? "Choose an amount or enter your own in US dollars." :
      directGift(data, "personYear", 5000) ? "Give $50 directly on Stripe. For another amount, request a secure link." : "Request a secure link for any amount."}</p>
    <div class="once-options">
      <form method="post" action="${action}" class="once-picks">${hidden("once")}${buttons}</form>
      <form method="post" action="${action}" class="once-custom">${hidden("once")}
        <label><span aria-hidden="true">$</span><span class="sr-only">Other amount in US dollars</span>
          <input type="text" name="amount" inputmode="decimal" placeholder="Other amount" required maxlength="9" pattern="([0-9]{1,6}([.][0-9]{1,2})?|[.][0-9]{1,2})" title="Enter dollars and up to two decimal places" aria-describedby="amount-help"></label>
        <button type="submit" class="button primary">${enabled ? "Continue" : "Request link"}</button>
      </form>
    </div>
    <p class="impact-note" id="amount-help">Minimum $0.50. One-time gifts never renew.</p>
  </section>`;
}

function personal(data: SupportData, enabled: boolean) {
  const rows = individual.map(([monthly, annual]) => `<tr>
    <th scope="row">${monthly.name}</th>
    <td>${choice(monthly, data, enabled)}</td><td>${choice(annual, data, enabled)}</td>
  </tr>`).join("");
  return `<section id="individuals" aria-labelledby="individual-title">
    <h2 id="individual-title">Individual support</h2>
    <p>${enabled ? "Monthly and annual gifts renew automatically. Choose an amount to continue to Stripe." :
      directGift(data, "personFounder", founder.cents) ? "Choose a monthly or annual amount to request a link by email. Founding gifts go directly to Stripe." :
      "Choose an amount to request a secure payment link by email."}</p>
    <table class="support-levels" aria-labelledby="individual-title">
      <thead><tr><th scope="col">Level</th><th scope="col">Monthly</th><th scope="col">Annual</th></tr></thead>
      <tbody>${rows}<tr><th scope="row">Founding supporter</th><td colspan="2">${choice(founder, data, enabled)}</td></tr></tbody>
    </table>
    ${oneTime(data, enabled)}
  </section>`;
}

function organizations(data: SupportData, enabled: boolean) {
  const rows = institutional.map(offer => `<tr>
    <th scope="row">${offer.name}</th><td>${choice(offer, data, enabled)}</td>
  </tr>`).join("");
  const invoice = contactLink(data.inKindEmail, "The Valley Desk · institutional invoice request",
    "Please send an invoice for institutional support.\n\nOrganization:\nSupport level:\nBilling contact:\nPurchase order (if required):");
  const acknowledgment = contactLink(data.inKindEmail, "The Valley Desk · acknowledgment request",
    "Please provide an acknowledgment of support for our organization.\n\nOrganization:\nPayment date:\nInvoice or receipt reference:");
  const once = !enabled && directGift(data, "institutionYear", 50000);
  return `<section id="institutions" aria-labelledby="institution-title">
    <h2 id="institution-title">Institutional support</h2>
    <p>${enabled ? "Annual gifts renew automatically on Stripe. If your organization needs an invoice, request one below." :
      directGift(data, "institutionFounder", 250000) ? "Request an annual payment link by email or ask for an invoice. Founding gifts go directly to Stripe." :
      "Choose an amount to request a link by email or ask for an invoice."}</p>
    <table class="support-levels" aria-labelledby="institution-title">
      <thead><tr><th scope="col">Level</th><th scope="col">Contribution</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="support-actions"><a href="${html(invoice)}">Request an invoice</a>
      ${once ? `<a href="${html(once)}" rel="noopener">Give $500 once on Stripe</a>` : ""}</div>
    <p>We can thank your organization by name and link to its website, with your permission.</p>
    <p>${enabled ? "Download an acknowledgment after payment. For invoices or earlier gifts, " : "After payment, "}
      <a href="${html(acknowledgment)}">request an acknowledgment</a> for your records.</p>
    <p>Anyone can <a href="${impactPath}/report" download>download the annual impact report</a>,
      <a href="${impactPath}#updates">follow quarterly updates</a> or <a href="/discover/suggest?type=dataset#suggest">suggest a public dataset</a>.</p>
  </section>`;
}

export function supportContent(data: SupportData = supportData, { enabled = false, testMode = false, totals = {} }: Options = {}) {
  const email = data.inKindEmail.trim();
  const kind = contactLink(email, "Gift in kind for The Valley Desk");
  const change = contactLink(email, "Change or cancel Valley Desk support");
  return `<article class="frame support-page">
    <header class="impact-head">
      <h1>${title}</h1>
      ${enabled && testMode ? '<p><strong>Test checkout only.</strong> No funds will transfer. Use Stripe test details only.</p>' : ""}
      <p class="lede">${summary} <span>${supportCosts()}</span></p>
    </header>
    ${compactImpact(totals, true)}
    <div class="impact-pair impact-columns">
      ${personal(data, enabled)}
      ${organizations(data, enabled)}
    </div>
    <section class="support-in-kind" aria-labelledby="support-kind-title">
      <h2 id="support-kind-title">Gifts in kind</h2>
      <p>Compute or API credits, data access and technical expertise help keep public tools running. We can credit these contributions on the homepage. <a href="${html(kind)}">Discuss a gift in kind</a>.</p>
    </section>
    <section class="support-letter" aria-labelledby="support-letter-title">
      <h2 id="support-letter-title">A note from Cole Lyons</h2>
      <p>I started The Valley Desk because it was hard to find this region’s papers, code, datasets and trials in one place. Keeping it accurate takes steady work, and the servers and data sources cost money each month.</p>
      <p>If the directory has saved you time, I’d be grateful for your support.</p>
      <p class="support-signature">Cole Lyons</p>
    </section>
    <section class="impact-policy" aria-label="Support terms">
      <p><strong>Independence.</strong> Everyone has the same access, with no advertising, paywall or sponsored listings. Support never affects research inclusion, ranking or coverage. Every listing follows the same <a href="/discover/methodology">evidence rules</a>.</p>
      <p><strong>Privacy and recognition.</strong> We don’t sell reader data. Leave the public name blank to give privately. With permission, we list names and optional websites on the homepage. You can also give in someone else’s honor. Founders stay listed for as long as the site runs. Other financial gifts receive twelve months of recognition from the most recent payment.</p>
      <p><strong>Payment.</strong> Stripe handles card details. Check the amount and renewal terms before confirming. To <a href="${html(change)}">change or cancel recurring support</a>, contact ${html(email)}. Never send payment details by email.</p>
    </section>
  </article>`;
}

export function supportPage(origin: string, nonce?: string, data: SupportData = supportData, nav: DirectoryNav = {}, assetVersion?: string, options: Options = {}) {
  return renderDirectoryPage({
    kind: "research", title: "Support The Valley Desk", summary, path: supportPath,
    content: supportContent(data, options), stylesheets: ["desk-impact.css"],
    schema: { "@type": "WebPage", name: "Support The Valley Desk", url: origin + supportPath, isPartOf: { "@id": origin + "/#website" } },
  }, directoryCatalog, origin, nonce, nav, assetVersion);
}

export function handleSupport(request: Request, origin: string, nonce?: string, data: SupportData = supportData, nav: DirectoryNav = {}, assetVersion?: string, options: Options = {}) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
  return new Response(request.method === "HEAD" ? null : supportPage(origin, nonce, data, nav, assetVersion, options), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
