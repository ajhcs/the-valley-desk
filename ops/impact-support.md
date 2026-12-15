# Impact and support

The Worker serves `/impact`, `/impact/report`, `/impact/updates.xml` and `/support` when the public directory is enabled. The homepage and support page share the same cost source as the report. Support appears when a verified Stripe Payment Link matches a published offer in [support.json](../src/content/support.json).

## Coverage

- The homepage reuses the directory summary. Other pages use the same visibility switches, removal ledgers and work grouping. Public versions count once per work in each collection. The homepage headline sums the five public collections.
- Institution totals count distinct institution profiles represented on a visible listing. Parent institutions and schools can have separate profiles. Counties come from the directory's geographic scope. Hospital counts use `in_hospital_denominator` from the Data Commons site roster.
- The seven complete UTC days ending yesterday count each work once if a visible version entered the directory or had a dated source event. A month or year alone cannot qualify. This differs from the activity-only view in What’s new, which includes today. The methods section links to both date filters.
- Cached projections use the current database revision. The weekly query also uses the UTC date. A missing or failed measurement stays unavailable. The homepage and support page never run the weekly or hospital queries.

## Expenses and funding

[impact.json](../src/content/impact.json) contains only public values. The operator reports that Cloudflare hosting averages $3.60 per day in December 2026. The site multiplies the daily average by 30 to show an estimate of $108 for 30 days. Only hosting counts toward this goal. Keep unpaid labor, other expenses and donated resources separate. Update the date and daily average together.

Keep `funding` null until a month has closed and all sources have been checked. Use the following fields in a single aggregate object for the latest reviewed month. Keep invoices, names, emails, account identifiers and payment records outside the repository.

| Field | Value |
| --- | --- |
| `month` | Closed calendar month in `YYYY-MM` |
| `hostingCents` | Cloudflare hosting bill for the month before applied credits, in USD cents |
| `individualsCents` | Net individual payments received during that month |
| `institutionsCents` | Net institutional payments received during that month |
| `creditsCents` | Infrastructure credits actually applied against that hosting bill |

Count cash available for hosting once, after fees and refunds, in the month received. Include one-time and annual gifts in that month only. An outstanding invoice or pledge contributes nothing until paid. Record applied credits separately from cash. Never count the same credit both as a discount on expenses and as funding. Leave other in-kind help and unpaid labor outside the financial total.

The display derives the covered amount, share, remaining need and any excess from the same numbers. Only publish explicit zeroes confirmed by the records. Negative or incomplete source amounts, a zero hosting bill and future or current months leave the meter hidden. The page always identifies the month.

## Payment paths

The default public page links directly to [Stripe Payment Links](https://docs.stripe.com/payment-links). The AJHCS account owns the original four links and the new Valley Desk links. The site needs no Stripe API key for these payments. Stripe Tax is off for this support. Requesting an invoice is optional.

The live links were verified on December 15, 2026. All amounts are in USD.

| Support | Monthly | Annual | Once |
| --- | --- | --- | --- |
| Friend | $3 | $30 | |
| Supporter | $5 | $50 | |
| Sustaining supporter | $10 | $100 | |
| Founding supporter | | | $250 |
| Community partner | | $100 | |
| Supporting institution | | $250 | |
| Sustaining institution | | $500 | |
| Founding institution | | | $2,500 |
| Individual gift | | | $5, $10, $25, $50 or a custom amount from $0.50 to $10,000 |
| Institutional gift | | | $500 |

Monthly and annual gifts renew until canceled. A year of recognition is a listing period. The original $50 and $500 links are one-time gifts, and each has a distinct link from the annual option at that price. Readers choose a custom amount on Stripe. The range above reflects the live custom price on this account.

[The offer list](../src/ingest/support-offers.ts) defines what readers see. [The verified link list](../src/content/support.json) records each public URL, billing interval and price in cents. A missing link or mismatched amount or interval leaves the option unavailable. Keep any private account or payment data out of both files.

Before changing a link, check the Stripe account against the existing Valley Desk links. Read back each live link and its single line item, including active status, quantity one, USD amount or bounds, interval and interval count. Check that no trial, discount or tax changes the advertised amount. Confirm the public name and website are optional and private organization information stays separate. Open the public page without submitting a payment and check the rendered amount and renewal terms. Run the support tests and verify the released buttons against the reviewed URLs. Removing a link from the site leaves existing subscriptions in Stripe in place.

Stripe shows a confirmation after checkout. Supporters can save or print that page. For a separate acknowledgment or a change or cancellation, verify the original payment or subscription in Stripe and the requester's identity. Use the subscription's own record and confirm the effective date of a change. A screenshot, redirect or email claim alone cannot verify payment.

### Optional server-created checkout

The production Payment Links above work independently of this integration. The optional Worker flow supports an in-browser acknowledgment when the site creates a Checkout Session and can verify the resulting payment. A standalone Payment Link does not set that browser cookie.

1. Start in an isolated test environment with its own canonical HTTPS origin. Use a Stripe test key scoped to the needed [Checkout Session creation](https://docs.stripe.com/api/checkout/sessions/create) and [retrieval](https://docs.stripe.com/api/checkout/sessions/retrieve) operations, including inline prices and subscriptions. Store the key only in a Worker secret named `SUPPORT_STRIPE_KEY`. Keep the existing `READER_RATE_LIMITER` binding. Set `SUPPORT_CHECKOUT_ENABLED` to the exact string `true` for that environment.
2. Confirm test mode appears before checkout. Exercise month, year, both founding gifts, custom gifts, cancellations and declined payments. Verify price, USD currency, renewal terms, optional recognition fields, private organization name and the return to the original browser. A test acknowledgment must say **TEST ONLY**.
3. Check subscription management, cancellation requests, receipt settings, staff access and refund handling in Stripe before a separately authorized production release. Production needs its own live secret. Removing the flag restores direct Payment Links. It leaves subscriptions already created in Stripe in place.

Only a verified, completed and paid Stripe session created by the Worker can produce a local acknowledgment download. The browser holds a secure session cookie for the latest checkout for 24 hours from creation. The reference in the return link alone cannot retrieve an acknowledgment. A later checkout replaces that cookie. For earlier payments, invoices, delayed payment methods or another device, verify the original receipt or paid invoice before issuing an acknowledgment. Never rely on a redirect, screenshot or email claim as payment evidence.

### Institutional support and recognition

- The invoice link asks for the organization, level, billing contact and any purchase order. Confirm amount, term and billing details before preparing an invoice. Keep card and bank details out of email. Reconcile payment through the actual billing provider.
- Publish only a reviewed, explicitly approved name and optional HTTPS site in `support.json`. A private organization name collected for acknowledgment provides no public consent. Leave a private gift off the name list. Review in-kind credits with the contributor.
- Use `founder` for permanent recognition, `year` with the most recent payment date for twelve months, and `in-kind` for donated services. Review changes, cancellations and refunds separately. Support never affects research eligibility, ranking, coverage or access.
- Add dated, verified dataset and capability releases to `updates` in `impact.json` in descending order. Use a working public path and a unique permanent `id` for each entry so RSS readers can link to it directly. The quarterly list and RSS feed share these entries. The downloadable annual report shows current coverage and this year’s releases through the date on the report. Archive the download at year end for an immutable copy. Anyone may suggest a dataset.

## Traffic

The initial public snapshot covers November 15 through December 14, 2026 UTC. These are [Cloudflare sampling estimates](https://developers.cloudflare.com/analytics/graphql-api/sampling/) for `thevalleydesk.org`, restricted to incoming requests. The [verified AI Crawler category](https://developers.cloudflare.com/bots/concepts/bot/verified-bots/) spans all paths and response codes. Successful API requests are GETs with 2xx responses on `/api/directory/*` and `/api/data/v1` including its descendants. The intersection is shown explicitly. Never add these totals together or describe them as readers.

For daily refresh, configure `IMPACT_ZONE_ID` for that hostname and a dedicated zone analytics read-only Worker secret named `IMPACT_ANALYTICS_TOKEN`. A cache miss on the page starts a background refresh when prior figures exist. A report waits for the query. A failed refresh briefly backs off and retains the reporting dates. With no credentials, the site displays the dated snapshot.

With the same two variables supplied securely to a local process, `npm run --silent impact:traffic` prints only the aggregate object. Check the dates, compare the API components and verify the overlap before replacing the fallback. The command has no write or deployment step.

### Optional measurement

Both dates default to null. The default site sends no visit or search signals. Enable only the measurements that can be reported reliably. Each start date should be the first complete UTC day of collection. If collection is interrupted, move the start date to the first complete day after recovery.

- `searchesFrom` enables a single empty POST on an explicit nonempty browser search. Typing, filters, pagination and API calls do not qualify. A total appears only after 30 complete UTC days. Automation is possible.
- `visitorsFrom` requires [Cloudflare Bot Management scores](https://developers.cloudflare.com/bots/concepts/bot-score/) in the Worker. Confirm scoring on the visit route before enabling it. The browser records a calendar month locally after a trusted pointer or keyboard interaction. The Worker accepts a likely human score from 30 to 99 and rejects verified bots and unscored requests from this estimate. Reporting starts with a complete month-to-date window through yesterday. People using multiple devices, shared browsers and storage or network restrictions affect this estimate.
- Signals omit cookies, search words and referring paths. The browser respects Do Not Track and Global Privacy Control. The Worker counts only successful, empty same-origin submissions through Cloudflare aggregates. There is no D1 event table. The hosting provider still processes ordinary HTTP request metadata.

## Local verification

Run `npm test`, `npm run build`, `npm run secret-scan`, `npm run test:policy-pdf` and `npm run ops:smoke`. The focused tests are available with `node --import tsx/esm --test test/public-impact.test.ts test/public-support.test.ts test/support-checkout.test.ts test/public-directory-datasets.test.ts`. They use SQLite fixtures, anonymous aggregates and simulated provider responses. No live card, receipt, invoice or email is required.
