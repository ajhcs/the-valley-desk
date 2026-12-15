/** Print only the public aggregate for manual review or a dated fallback refresh.
 * Never read the deployment account credentials or change the published snapshot. */
import { fetchTraffic } from "../src/ingest/public-impact-traffic.ts";

const { IMPACT_ZONE_ID: zone, IMPACT_ANALYTICS_TOKEN: token } = process.env;
if (!zone || !token) {
  console.error("Set IMPACT_ZONE_ID and IMPACT_ANALYTICS_TOKEN to read the public site's request counts.");
  process.exitCode = 1;
} else {
  try {
    const traffic = await fetchTraffic(zone, token, new Date());
    console.log(JSON.stringify({ traffic }, null, 2));
  } catch {
    console.error("Unable to verify the Cloudflare aggregates. Keep the existing dated snapshot.");
    process.exitCode = 1;
  }
}
