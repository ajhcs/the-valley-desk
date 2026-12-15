import { directoryCatalog } from "./public-directory-data";
import type { ImpactEnv } from "./public-impact-data";
import { directoryNav } from "./public-directory-kinds";
import { renderDirectoryPage } from "./public-directory-page";
import { html } from "./public-directory-ui";
import { directGift, supportData, supportPath } from "./public-support-data";
import { money } from "./public-impact-funding";
import { charge, contactLink, selectOffer, type Offer } from "./support-offers";

type Limiter = { limit(options: { key: string }): Promise<{ success: boolean }> };
export type CheckoutEnv = ImpactEnv & {
  SUPPORT_CHECKOUT_ENABLED?: string;
  SUPPORT_STRIPE_KEY?: string;
  READER_RATE_LIMITER?: Limiter;
};
const checkout = "https://api.stripe.com/v1/checkout/sessions";
const stripeVersion = "2026-11-18.endive";
const privateHeaders = { "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow" };
const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
const session = /^cs_(?:test|live)_[A-Za-z0-9]{12,200}$/;
const cookieName = "__Host-tvd-checkout";
export function checkoutEnabled(env: CheckoutEnv) {
  return env.SUPPORT_CHECKOUT_ENABLED === "true" && typeof env.READER_RATE_LIMITER?.limit === "function" &&
    /^(rk|sk)_(test|live)_[a-zA-Z0-9]{12,}$/.test(env.SUPPORT_STRIPE_KEY ?? "");
}

function fields(form: URLSearchParams, offer: Offer) {
  const institution = offer.who === "institution";
  const labels = [
    ...(institution ? [["organization", "Organization for private acknowledgment"]] : []),
    ["display", "Public name (leave blank to stay private)"], ["website", "Website for your public name"],
    ...(!institution ? [["givenby", "Given by (for a gift in someone’s name)"]] : []),
  ];
  labels.forEach(([key, label], i) => {
    const field = `custom_fields[${i}]`;
    form.set(field + "[key]", key);
    form.set(field + "[type]", "text");
    form.set(field + "[label][type]", "custom");
    form.set(field + "[label][custom]", label);
    form.set(field + "[optional]", key === "organization" ? "false" : "true");
  });
}

export function sessionParameters(offer: Offer, origin: string, ref: string) {
  const recurring = offer.interval !== "once";
  const price = "line_items[0][price_data]";
  const params = new URLSearchParams({
    mode: recurring ? "subscription" : "payment",
    client_reference_id: ref,
    success_url: origin + "/support/thanks?ref=" + ref,
    cancel_url: origin + supportPath + (offer.who === "institution" ? "#institutions" : offer.id === "once" ? "#once" : "#individuals"),
    "metadata[valley_desk_plan]": offer.id,
    "metadata[valley_desk_cents]": String(offer.cents),
    "line_items[0][quantity]": "1",
    [price + "[currency]"]: "usd",
    [price + "[unit_amount]"]: String(offer.cents),
    [price + "[product_data][name]"]: "The Valley Desk · " + offer.name,
  });
  if (recurring) {
    params.set(price + "[recurring][interval]", offer.interval);
    params.set("subscription_data[metadata][valley_desk_plan]", offer.id);
  } else params.set("payment_intent_data[metadata][valley_desk_plan]", offer.id);
  fields(params, offer);
  return params;
}

type CheckoutSession = {
  object: string;
  id: string;
  livemode: boolean;
  url?: string;
  client_reference_id: string;
  status: string;
  payment_status: string;
  amount_total: number;
  currency: string;
  mode: string;
  metadata?: { valley_desk_plan?: string; valley_desk_cents?: string };
  custom_fields?: { key?: string; text?: { value?: string } }[];
};

async function stripe(key: string, id: string | null, body?: URLSearchParams, attempt?: string) {
  const response = await fetch(id ? checkout + "/" + id : checkout, {
    method: id ? "GET" : "POST", redirect: "manual", signal: AbortSignal.timeout(8000),
    headers: {
      "Stripe-Version": stripeVersion, authorization: "Bearer " + key,
      ...(!id ? { "content-type": "application/x-www-form-urlencoded", "Idempotency-Key": `tvd-${attempt}` } : {}),
    },
    body,
  });
  if (!response.ok) throw Error("Checkout unavailable");
  const data = await response.json() as CheckoutSession;
  if (data?.object !== "checkout.session" || typeof data.id !== "string" || !session.test(data.id) ||
      data.livemode !== key.includes("_live_") || data.id.startsWith("cs_live_") !== data.livemode) throw Error("Invalid checkout");
  return data;
}

async function readForm(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded" || !request.body) return;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(512);
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.length > bytes.length) { await reader.cancel(); return; }
    bytes.set(value, size);
    size += value.length;
  }
  const form = new URLSearchParams(new TextDecoder().decode(bytes.subarray(0, size)));
  if ([...form.keys()].some(k => !["plan", "amount", "ref"].includes(k) || form.getAll(k).length !== 1)) return;
  const ref = form.get("ref");
  const offer = selectOffer(form.get("plan") ?? "", form.get("amount"));
  return ref && uuid.test(ref) && offer ? { ref, offer } : undefined;
}

function requestLink(offer: Offer) {
  const terms = charge(offer);
  const email = supportData.inKindEmail;
  const url = contactLink(email, `The Valley Desk · ${offer.name} · ${terms}`,
    `I’d like to support The Valley Desk at ${terms} (${offer.name}). Please send a secure payment link.`);
  return `<p>Ask Cole for a secure payment link at <a href="${html(url)}">${html(email)}</a>. No payment has been made. Please keep card and bank details out of email.</p>
    <p><a class="button primary" href="${html(url)}">Open email request</a></p>`;
}

function sessionOffer(data: CheckoutSession): Offer | undefined {
  const id = data.metadata?.valley_desk_plan, rawCents = data.metadata?.valley_desk_cents;
  if (typeof id !== "string" || typeof rawCents !== "string" || !/^[1-9]\d{0,7}$/.test(rawCents)) return;
  const cents = Number(rawCents);
  const choice = selectOffer(id, id === "once" ? (cents / 100).toFixed(2) : null);
  if (!choice || cents !== choice.cents || data.amount_total !== cents || data.currency !== "usd" ||
      data.mode !== (choice.interval === "once" ? "payment" : "subscription")) return;
  return choice;
}

function acknowledgment(data: CheckoutSession, offer: Offer) {
  const organization = Array.isArray(data.custom_fields) && offer.who === "institution"
    ? data.custom_fields.find(f => f?.key === "organization")?.text?.value : undefined;
  const name = typeof organization === "string" ? organization.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").trim().slice(0, 180) : "";
  const date = new Date().toISOString().slice(0, 10);
  const receipt = [
    data.livemode ? "" : "TEST ONLY · No funds transferred\n",
    "THE VALLEY DESK", "Acknowledgment of support", "",
    ...(name ? [name] : []), offer.name, `Payment verified · ${money(offer.cents)} USD`,
    `Contribution terms · ${charge(offer)}`,
    `Verified on ${date} UTC · Reference ${data.client_reference_id}`, "",
    "Thank you for helping keep Delaware Valley research and health data open to everyone.",
    "Support never influences listing decisions, rankings or coverage.",
    "https://thevalleydesk.org/impact",
  ];
  return new Response(receipt.join("\n").trim() + "\n", {
    headers: { ...privateHeaders, "content-type": "text/plain; charset=utf-8",
      "content-disposition": `attachment; filename="valley-desk-acknowledgment-${date}.txt"` },
  });
}

/** Only the initiating browser can download a verified acknowledgment. The
 * session id remains in an HttpOnly cookie, never in URLs or analytics. */
export async function handleCheckout(request: Request, env: CheckoutEnv, origin: string, nonce?: string) {
  const url = new URL(request.url);
  const create = url.pathname === "/support/checkout";
  const download = url.pathname === "/support/acknowledgment";
  const method = create ? "POST" : "GET";
  const page = async (title: string, body: string, status = 200) => new Response(renderDirectoryPage({
    kind: "research", title, path: supportPath, stylesheets: ["desk-impact.css"], summary: "Contributions to The Valley Desk", robots: "noindex, nofollow",
    content: `<article class="frame page prose-page support-result"><h1>${html(title)}</h1>${body}<p><a href="/support">Back to support options</a></p></article>`,
  }, directoryCatalog, origin, nonce, status === 200
    ? await directoryNav(env.VALLEY_DESK_DB, env.PUBLICATIONS_PUBLIC_ENABLED === "true", !!env.VALLEY_DATA_DB) : {}, env.CF_VERSION_METADATA?.id), {
    status, headers: { ...privateHeaders, "content-type": "text/html; charset=utf-8" },
  });
  const unconfirmed = () => page("Payment not confirmed", `<p>We couldn’t verify a completed payment in this browser. If you’ve already paid, check your Stripe receipt before trying again.</p>
    <p><a href="${html(contactLink(supportData.inKindEmail, "The Valley Desk · acknowledgment request"))}">Request an acknowledgment</a></p>`, 409);
  if (request.method !== method) return new Response(null, { status: 405, headers: { ...privateHeaders, allow: method } });
  if (url.origin !== origin || (create && request.headers.get("origin") !== origin)) return new Response(null, { status: 403, headers: privateHeaders });
  const enabled = checkoutEnabled(env);
  const address = request.headers.get("cf-connecting-ip") || "unknown";
  if (enabled && !(await env.READER_RATE_LIMITER!.limit({ key: "support:" + address }).catch(() => ({ success: false }))).success) {
    return page("Please try again shortly", "<p>Too many checkout requests. Wait a minute and try again.</p>", 429);
  }
  if (create) {
    const choice = await readForm(request).catch(() => undefined);
    if (!choice) return page("Check your contribution", "<p>Choose a listed level or enter a one-time amount between $0.50 and $999,999.99, with at most two decimal places.</p>", 400);
    const { ref, offer } = choice;
    if (!enabled) {
      const direct = offer.id === "once" && directGift(supportData, "personYear", offer.cents);
      if (direct) return page(`Give ${charge(offer)}`, `<p>Confirm this one-time contribution on Stripe. No payment has been made.</p>
        <p><a class="button primary" rel="noopener" href="${html(direct)}">Continue to Stripe</a></p>`);
      return page(`Request a link for ${charge(offer)}`, requestLink(offer));
    }
    try {
      const data = await stripe(env.SUPPORT_STRIPE_KEY!, null, sessionParameters(offer, origin, ref), `${ref}-${offer.id}-${offer.cents}`);
      const selected = sessionOffer(data);
      if (data.status !== "open" || data.payment_status !== "unpaid" || data.client_reference_id !== ref ||
          selected?.id !== offer.id || selected.cents !== offer.cents || typeof data.url !== "string") throw Error("Unexpected offer");
      const redirect = new URL(data.url);
      if (redirect.origin !== "https://checkout.stripe.com" || redirect.username || redirect.password ||
          redirect.pathname !== "/c/pay/" + data.id) throw Error("Invalid checkout destination");
      return new Response(null, { status: 303, headers: {
        ...privateHeaders, location: redirect.href,
        "set-cookie": `${cookieName}=${data.id}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=86400`,
      } });
    } catch {
      return page("Stripe checkout is unavailable", requestLink(offer), 503);
    }
  }
  const ref = url.searchParams.get("ref") ?? "";
  const id = (request.headers.get("cookie") ?? "").split(/;\s*/).find(c => c.startsWith(cookieName + "="))?.slice(cookieName.length + 1);
  if (!enabled || !id || !session.test(id) || !uuid.test(ref)) return unconfirmed();
  const data = await stripe(env.SUPPORT_STRIPE_KEY!, id).catch(() => undefined);
  if (!data || data.id !== id || data.client_reference_id !== ref ||
      data.status !== "complete" || data.payment_status !== "paid") return unconfirmed();
  const offer = sessionOffer(data);
  if (!offer) return unconfirmed();
  if (download) return acknowledgment(data, offer);
  return page(data.livemode ? "Thank you for supporting The Valley Desk" : "Test checkout completed", `
    <p>${data.livemode ? "" : "Test only. No funds transferred. "}${html(offer.name)} · ${charge(offer)}</p>
    <p><a class="button primary" href="/support/acknowledgment?ref=${ref}">Download acknowledgment</a></p>
    <p>Available in this browser for 24 hours from the start of checkout. <a href="/impact">See what your support makes possible</a>.</p>`);
}
