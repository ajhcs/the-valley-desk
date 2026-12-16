import published from "../content/impact.json";
import { completedDays, utcDay } from "./public-impact-data";
import { defaultCache, type CacheStore } from "./public-directory-cache";

export type Traffic = {
  from: string; through: string;
  api: number | null;
  crawlers: number | null;
  overlap: number | null;
  searches: number | null;
  visitors?: { from: string; n: number };
};
export type AnalyticsEnv = { IMPACT_ZONE_ID?: string; IMPACT_ANALYTICS_TOKEN?: string };
type Measurement = { searchesFrom: string | null; visitorsFrom: string | null };
type BotInfo = { verifiedBotCategory?: string; botManagement?: { score?: number; verifiedBot?: boolean } };

const validDay = (value: string | null): value is string =>
  !!value && /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) && utcDay(new Date(value)) === value;
const active = (since: string | null, day: string) => validDay(since) && since <= day;

export function measurementAttributes(config: Measurement = published, now = new Date()) {
  const today = utcDay(now);
  return (active(config.searchesFrom, today) ? ' data-count-searches' : "") +
    (active(config.visitorsFrom, today) ? ' data-count-visitors' : "");
}

// workerd supplies a readable stream even for some zero-length POSTs.
// Stop on the first chunk so a client cannot make this buffer a payload.
async function emptyBody(request: Request) {
  const length = request.headers.get("content-length");
  if (length !== null && length !== "0") return false;
  if (!request.body) return true;
  const reader = request.body.getReader();
  try {
    const { done } = await reader.read();
    if (!done) await reader.cancel();
    return done;
  } finally {
    reader.releaseLock();
  }
}

/** Empty, first-party POSTs only. The aggregate below counts 204 responses.
 * No D1 writes, personal identifiers, search terms or client-supplied bot labels. */
export async function measure(request: Request & { cf?: BotInfo }, origin: string, config: Measurement = published, now = new Date()) {
  const url = new URL(request.url);
  const visitor = url.pathname === "/impact/visit";
  const available = active(visitor ? config.visitorsFrom : config.searchesFrom, utcDay(now));
  const respond = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });
  if (!available || (!visitor && url.pathname !== "/impact/search")) return respond(404);
  if (request.method !== "POST" || url.origin !== origin || request.headers.get("origin") !== origin ||
      request.headers.get("sec-fetch-site") !== "same-origin" || url.search ||
      request.headers.get("sec-gpc") === "1" || request.headers.get("dnt") === "1" ||
      !(await emptyBody(request).catch(() => false))) return respond(403);
  if (visitor) {
    const info = request.cf?.botManagement;
    const score = info?.score ?? 0;
    if (info?.verifiedBot !== false || request.cf?.verifiedBotCategory || score < 30 || score > 99 || !Number.isInteger(score)) return respond(202);
  }
  return respond(204);
}

const api = 'clientRequestHTTPMethodName:"GET",edgeResponseStatus_geq:200,edgeResponseStatus_lt:300,OR:[{clientRequestPath_like:"/api/data/v1/%"},{clientRequestPath:"/api/data/v1"},{clientRequestPath_like:"/api/directory/%"}]';
const crawlers = 'verifiedBotCategory:"AI Crawler"';
const signal = (path: string) => `clientRequestPath:"/impact/${path}",clientRequestHTTPMethodName:"POST",edgeResponseStatus:204`;

/** Read one host, completed UTC days only. The intersection keeps API and crawler totals distinct. */
export async function fetchTraffic(zone: string, token: string, now: Date, config: Measurement = published): Promise<Traffic> {
  if (!/^[a-f0-9]{32}$/.test(zone) || !token) throw Error("No impact analytics configuration");
  const { from, through } = completedDays(now, 30);
  const end = utcDay(now);
  const month = end.slice(0, 7) + "-01";
  const group = (key: string, filter: string, start = from) =>
    `${key}:httpRequestsAdaptiveGroups(limit:1,filter:{datetime_geq:"${start}T00:00:00Z",datetime_lt:"${end}T00:00:00Z",requestSource:"eyeball",clientRequestHTTPHost:"thevalleydesk.org",${filter}}){count}`;
  const query = `query {viewer {zones(filter:{zoneTag:"${zone}"}) {
    ${group("api", api)}
    ${group("crawlers", crawlers)}
    ${group("overlap", api + "," + crawlers)}
    ${active(config.searchesFrom, from) ? group("searches", signal("search")) : ""}
    ${month < end && active(config.visitorsFrom, month) ? group("visitors", signal("visit"), month) : ""}
  }}}`;
  const response = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ query }), signal: AbortSignal.timeout(8000), redirect: "manual",
  });
  if (!response.ok) throw Error("Analytics unavailable");
  const payload = await response.json();
  const zones = payload?.data?.viewer?.zones;
  if (payload?.errors?.length || !Array.isArray(zones) || zones.length !== 1) throw Error("Incomplete zone analytics");
  function value(key: string): number | null {
    const results = zones[0]?.[key];
    const n = results?.[0]?.count;
    return Array.isArray(results) && results.length === 1 && Number.isSafeInteger(n) && n >= 0 ? n : null;
  }
  const apiTotal = value("api"), bots = value("crawlers"), both = value("overlap");
  if (apiTotal == null || bots == null) throw Error("Missing request counts");
  const visitors = month < end && active(config.visitorsFrom, month) ? value("visitors") : null;
  return {
    from, through, api: apiTotal, crawlers: bots,
    overlap: both !== null && both <= Math.min(apiTotal, bots) ? both : null,
    searches: active(config.searchesFrom, from) ? value("searches") : null,
    ...(visitors != null ? { visitors: { from: month, n: visitors } } : {}),
  };
}

/** Keep one dated aggregate per edge cache. On the first visit of a UTC day,
 * show the last published figures while the Worker refreshes them. The report
 * waits for fresh data on a miss. Briefly back off on missing or failed reads. */
export async function readTraffic(
  env: AnalyticsEnv, now: Date, cache: CacheStore | undefined = defaultCache(),
  waitUntil?: (work: Promise<unknown>) => void,
): Promise<Traffic | undefined> {
  const { IMPACT_ZONE_ID: zone, IMPACT_ANALYTICS_TOKEN: token } = env;
  const day = utcDay(now);
  let latest: Traffic | undefined = published.traffic.through < day ? published.traffic : undefined;
  if (!zone || !token) return latest;
  const key = new Request(`https://directory-cache.invalid/impact/v2/${published.searchesFrom}/${published.visitorsFrom}`);
  const hit = await cache?.match(key).catch(() => undefined);
  if (hit?.ok) {
    const saved = await hit.json().catch(() => undefined) as Traffic | undefined;
    if (saved && saved.through < day && (!latest || saved.through >= latest.through)) {
      latest = saved;
      if (saved.through === completedDays(now, 1).through) return latest;
    }
  }
  // A failed refresh must not replace a good dated report with a short-lived
  // error. Only check the retry marker when the report actually needs a refresh.
  const retry = new Request(key.url + "/retry/" + day);
  if ((await cache?.match(retry).catch(() => undefined))?.ok) return latest;
  async function refresh() {
    const data = await fetchTraffic(zone!, token!, now).catch(() => undefined);
    // Retain a successful read for a week. Its date, not its TTL, determines
    // freshness. No visitor or credential ever appears in the cache.
    const entry = data ? Response.json(data, { headers: { "cache-control": "public,max-age=604800" } }) :
      new Response(null, { status: 204, headers: { "cache-control": "public,max-age=600" } });
    await cache?.put(data ? key : retry, entry).catch(() => undefined);
    return data ?? latest;
  }
  if (cache && waitUntil && latest) {
    waitUntil(refresh());
    return latest;
  }
  return refresh();
}
