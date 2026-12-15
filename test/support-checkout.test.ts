import assert from "node:assert/strict";
import test from "node:test";
import worker from "../worker.js";
import { checkoutEnabled, handleCheckout, sessionParameters } from "../src/ingest/support-checkout";
import { selectOffer } from "../src/ingest/support-offers";
import { supportContent } from "../src/ingest/public-support";
import { supportData } from "../src/ingest/public-support-data";

const origin = "https://thevalleydesk.org";
const ref = "621a3481-046f-4481-b1f4-4d89001184f5";
const id = "cs_test_" + "session".repeat(4);
const env = {
  DIRECTORY_PUBLIC_ENABLED: "true", SUPPORT_CHECKOUT_ENABLED: "true",
  SUPPORT_STRIPE_KEY: ["rk", "test", "local".repeat(5)].join("_"),
  READER_RATE_LIMITER: { limit: async () => ({ success: true }) },
};
const headers = { origin, "content-type": "application/x-www-form-urlencoded" };
const post = (params: string) => new Request(origin + "/support/checkout", {
  method: "POST", headers, body: `ref=${ref}&${params}`,
});
const paid = {
  object: "checkout.session", livemode: false, id, client_reference_id: ref, status: "complete", payment_status: "paid",
  mode: "subscription", amount_total: 10000, currency: "usd", metadata: { valley_desk_plan: "community", valley_desk_cents: "10000" },
  custom_fields: [{ key: "organization", text: { value: "A & B\nHospital" } }, { key: "display", text: { value: "private field" } }],
};
const path = (part: string) => origin + "/support/" + part + "?ref=" + ref;
const confirmation = (cookie: string, part = "acknowledgment") => new Request(path(part), { headers: { cookie } });

test("all published levels use the matching server price, mode and interval", () => {
  const page = supportContent(supportData, { enabled: true });
  const levels = [
    ["friend-month", 300, "month"], ["friend-year", 3000, "year"],
    ["supporter-month", 500, "month"], ["supporter-year", 5000, "year"],
    ["sustaining-month", 1000, "month"], ["sustaining-year", 10000, "year"],
    ["founder", 25000, "once"], ["community", 10000, "year"], ["supporting-institution", 25000, "year"],
    ["sustaining-institution", 50000, "year"], ["founding-institution", 250000, "once"],
  ] as const;
  for (const [plan, amount, cadence] of levels) {
    assert.ok(page.includes(`name="plan" value="${plan}"`));
    const offer = selectOffer(plan, null)!;
    const data = sessionParameters(offer, origin, ref);
    const price = "line_items[0][price_data]";
    assert.equal(data.get("mode"), cadence === "once" ? "payment" : "subscription");
    assert.equal(data.get(price + "[unit_amount]"), String(amount));
    assert.equal(data.get(price + "[currency]"), "usd");
    assert.equal(data.get(price + "[recurring][interval]"), cadence === "once" ? null : cadence);
    assert.equal(data.get("metadata[valley_desk_plan]"), plan);
    assert.equal(data.get("success_url"), path("thanks"));
    assert.equal(data.get("client_reference_id"), ref);
    assert.equal(data.get("custom_fields[0][optional]"), offer.who === "institution" ? "false" : "true");
    assert.equal(data.get("custom_fields[1][optional]"), "true");
    assert.equal(data.get("custom_fields[2][optional]"), "true");
    assert.equal(data.has("custom_fields[3][key]"), false);
    assert.equal(selectOffer(plan, "0.01"), undefined);
  }
  assert.equal(new Set([...page.matchAll(/name="ref" value="([^"]+)"/g)].map(m => m[1])).size, 13);
});

test("one-time dollar amounts are parsed exactly, never rounded or converted to plans", () => {
  for (const [input, cents] of Object.entries({ "5": 500, "10": 1000, "25": 2500, "50": 5000, " 12.34 ": 1234, ".50": 50, "005.4": 540, "999999.99": 99999999 })) {
    const gift = selectOffer("once", input)!;
    assert.equal(gift.cents, cents);
    assert.equal(sessionParameters(gift, origin, ref).get("mode"), "payment");
  }
  for (const invalid of [null, "", " ", "-5", "Infinity", "NaN", "0", "0.49", "1e2", "12.345", "2,000", "$5", "0x80", "1000000", "5\n5", "5a"]) {
    assert.equal(selectOffer("once", invalid), undefined, String(invalid));
  }
});

test("stale checkout forms still offer a matching Stripe link without an email request or a server key", async t => {
  const mock = t.mock.method(globalThis, "fetch", async () => { throw Error("Offline"); });
  for (const [form, plan] of [
    ["plan=friend-month", "friend-month"], ["plan=once&amount=50.00", "once-50"],
    ["plan=once&amount=3.60", "once-custom"], ["plan=once&amount=500", "once-custom"],
    ["plan=supporter-year", "supporter-year"], ["plan=community", "community"],
  ]) {
    const page = await worker.fetch(post(form), { DIRECTORY_PUBLIC_ENABLED: "true" }, {});
    assert.equal(page.status, 200);
    const text = await page.text();
    assert.ok(text.includes(`href="${supportData.checkout[plan]!.url}"`), plan);
    assert.doesNotMatch(text, /Request a link|Open email request|Please send a secure payment link/);
  }
  const excess = await handleCheckout(post("plan=once&amount=10000.01"), {}, origin);
  assert.doesNotMatch(await excess.text(), /buy\.stripe\.com/);
  assert.equal(mock.mock.callCount(), 0);
  assert.equal(checkoutEnabled({ ...env, READER_RATE_LIMITER: undefined }), false);
  assert.equal(checkoutEnabled({ ...env, SUPPORT_CHECKOUT_ENABLED: "false" }), false);
  assert.equal(checkoutEnabled({ ...env, SUPPORT_STRIPE_KEY: "not a key" }), false);
});

test("the Worker accepts only same-origin bounded checkout submissions", async t => {
  const mock = t.mock.method(globalThis, "fetch", async () => { throw Error("Offline"); });
  for (const invalid of ["plan=unknown", "plan=once", "plan=once&amount=0", "plan=once&amount=50&amount=100", "plan=friend-month&amount=5",
    "plan=community&currency=eur", "plan=community&plan=founder", "plan=toString", "plan=" + "x".repeat(513), "plan=founder&ref=abc"]) {
    assert.equal((await worker.fetch(post(invalid), env, {})).status, 400, invalid);
  }
  for (const source of ["", "https://elsewhere.example", "null"]) {
    const req = post("plan=community");
    req.headers.set("origin", source);
    assert.equal((await handleCheckout(req, env, origin)).status, 403);
  }
  const wrongType = post("plan=community");
  wrongType.headers.set("content-type", "text/plain");
  assert.equal((await handleCheckout(wrongType, env, origin)).status, 400);
  assert.equal((await handleCheckout(new Request(origin + "/support/checkout"), env, origin)).status, 405);
  for (const limit of [async () => ({ success: false }), async () => { throw Error(); }]) {
    assert.equal((await handleCheckout(post("plan=community"), { ...env, READER_RATE_LIMITER: { limit } }, origin)).status, 429);
  }
  assert.equal(mock.mock.callCount(), 0);
});

test("a hosted session leads to a private acknowledgment for the correct paid gift only", async t => {
  const destination = "https://checkout.stripe.com/c/pay/" + id + "#hosted";
  const requests: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    return Response.json(init.method === "POST" ? { ...paid, url: destination, status: "open", payment_status: "unpaid" } : paid);
  });
  const submit = () => worker.fetch(post("plan=community"), env, {});
  const response = await submit();
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), destination);
  const cookie = response.headers.get("set-cookie")!;
  assert.match(cookie, /HttpOnly; SameSite=Lax; Secure; Max-Age=86400/);
  assert.match(response.headers.get("cache-control")!, /no-store/);
  await submit();
  assert.equal(requests[0].url, "https://api.stripe.com/v1/checkout/sessions");
  assert.equal(requests[0].init.redirect, "manual", "Workers support manual redirect handling");
  assert.equal(new Headers(requests[0].init.headers).get("idempotency-key"), `tvd-${ref}-community-10000`);
  assert.deepEqual(requests[0].init.headers, requests[1].init.headers);
  const thanks = await worker.fetch(confirmation(cookie, "thanks"), env, {});
  assert.equal(thanks.status, 200);
  const html = await thanks.text();
  assert.match(html, /Test checkout completed/);
  assert.match(html, /Download acknowledgment/);
  assert.ok(!html.includes(id) && !html.includes(env.SUPPORT_STRIPE_KEY) && !html.includes("Hospital"));
  const receipt = await worker.fetch(confirmation(cookie), env, {});
  const body = await receipt.text();
  assert.equal(receipt.status, 200);
  assert.match(receipt.headers.get("content-disposition")!, /attachment; filename="valley-desk-acknowledgment-/);
  assert.match(receipt.headers.get("cache-control")!, /no-store/);
  assert.match(body, /A & B Hospital/);
  assert.match(body, /TEST ONLY/);
  assert.match(body, /\$100 per year/);
  assert.doesNotMatch(body, /private field|cs_test_/);
});

test("unpaid, wrong account mode, altered, unbound or missing sessions cannot create receipts", async t => {
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json(paid));
  const request = () => confirmation("__Host-tvd-checkout=" + id);
  assert.equal((await handleCheckout(confirmation(""), env, origin)).status, 409);
  assert.equal((await handleCheckout(confirmation("__Host-tvd-checkout=bad"), env, origin)).status, 409);
  assert.equal(mock.mock.callCount(), 0);
  for (const override of [{ payment_status: "unpaid" }, { status: "open" }, { client_reference_id: "other" }, { livemode: true },
    { id: id + "2" }, { currency: "cad" }, { mode: "payment" }, { amount_total: 0 }, { metadata: {} },
    { amount_total: 1, metadata: { valley_desk_plan: "community", valley_desk_cents: "1" } }]) {
    mock.mock.mockImplementation(async () => Response.json({ ...paid, ...override }));
    const receipt = await handleCheckout(request(), env, origin);
    assert.equal(receipt.status, 409);
    assert.equal(receipt.headers.get("content-disposition"), null);
    assert.doesNotMatch(await receipt.text(), /Download acknowledgment|Hospital/);
  }
});

test("Stripe failures and unexpected redirect URLs never reveal provider payloads", async t => {
  const mock = t.mock.method(globalThis, "fetch", async () => new Response("private error", { status: 403 }));
  assert.equal((await handleCheckout(post("plan=community"), env, origin)).status, 503);
  mock.mock.mockImplementation(async () => Response.redirect("https://elsewhere.example", 307));
  for (const url of ["", "https://checkout.stripe.com.example.org/c/pay/" + id, "https://checkout.stripe.com/c/pay/else", "javascript:alert(1)"]) {
    if (url) mock.mock.mockImplementation(async () => Response.json({ ...paid, url, payment_status: "unpaid", status: "open" }));
    const result = await handleCheckout(post("plan=community"), env, origin);
    assert.equal(result.status, 503);
    assert.equal(result.headers.get("location"), null);
    assert.doesNotMatch(await result.text(), /private error|example.org|alert\(1\)|buy\.stripe\.com|Open email request/);
  }
});

test("checkout never redirects to a session with the wrong reference, price, status or cadence", async t => {
  const ready = { ...paid, status: "open", payment_status: "unpaid", url: "https://checkout.stripe.com/c/pay/" + id };
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json(ready));
  for (const change of [{ amount_total: 100 }, { mode: "payment" }, { currency: "eur" }, { status: "complete" },
    { payment_status: "paid" }, { metadata: {} }, { client_reference_id: "incorrect" }, { livemode: true }]) {
    mock.mock.mockImplementation(async () => Response.json({ ...ready, ...change }));
    const result = await handleCheckout(post("plan=community"), env, origin);
    assert.equal(result.status, 503);
    assert.equal(result.headers.get("location"), null);
    assert.equal(result.headers.get("set-cookie"), null);
  }
});

test("only the enabled support form can redirect a submission to hosted Checkout", async () => {
  for (const [path, enabled, expected] of [["/support", true, true], ["/support/", true, true],
    ["/support", false, false], ["/impact", true, false], ["/support/thanks", true, false]] as const) {
    const response = await worker.fetch(new Request(origin + path), { ...env, SUPPORT_CHECKOUT_ENABLED: String(enabled) }, {});
    const csp = response.headers.get("content-security-policy")!;
    assert.equal((await response.text()).includes("Test checkout only."), expected);
    assert.equal(csp.includes("https://checkout.stripe.com"), expected, path);
    assert.ok(csp.includes("form-action 'self'"));
    assert.ok(csp.includes("frame-ancestors 'none'"));
  }
});
