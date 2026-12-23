# Hospital filing checks

The site uses the private `the-valley-desk-filing-checks` Worker for hospital filing lookups. The reader sends a 16-character filing identifier and an HTML flag to a named Durable Object. Two coordinators split requests by the first digit of the filing ID. The placement hint follows the Commons database. The coordinator has no public route, credentials for price storage or access to the directory database.

## Publication and withdrawal

Each coordinator groups up to 32 waiting requests and ordinarily waits up to 12 ms to collect them. The queue holds at most 256 additional requests while two reads are running. The coordinator detaches a group before starting its SQL statement. Later arrivals always get a new statement. One fresh read selects the current sealed release, source, record and drug links for all distinct IDs. Each caller checks the URL-derived identifier, indexed status and file digest before reading prices.

A withdrawal committed before a statement's snapshot takes effect for that statement. A request that already read the old snapshot can finish. No published decisions survive for reuse. There are no Durable Object storage calls. A missing locator still requires a live catalog check for legacy links.

If a coordinator call fails in transport, the Worker uses a fresh direct D1 lookup. Database overload, a full queue and timeouts fail closed. The public caller allows eight seconds for a coordinator response. A database import may trigger one short delayed read within the same group. The trace records batch size, distinct IDs, timing and whether the request accounts for the physical query. Only one caller per group accounts for D1 queries and rows. Trace samples alone cannot establish total database usage.

## Verification and rollout

Run `npm test`, `npm run build` and `npm run secret-scan`. The regional suite includes the SQL plans, same-file withdrawal during a blocked read, queue bounds, overload and timeout checks. Verify both Worker bundles with Wrangler dry runs. The two configurations must bind the same Commons D1 database.

Deploy the private Worker from `wrangler.filing-checks.jsonc` before enabling its binding on the main Worker. Check that workers.dev, preview URLs and public routes are absent and that the class has the expected D1 binding. The class migration creates the private namespace and makes no D1 schema changes. Keep the private protocol compatible with all live site versions. Stage the main Worker separately and verify both price API and HTML reads at partial traffic before increasing the rollout.

To roll back, direct site traffic to the preceding verified site Worker with direct filing reads. Before changing traffic, check the current deployment and the version to restore. The private namespace can stay idle. Keep source holds in force throughout rollback and verify status, content and pricing links again.
