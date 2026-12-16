import sources from "./ai-sources.json" with { type: "json" };

const providers = new Map(Object.entries(sources).flatMap(([name, hosts]) =>
  hosts.map((host) => [host, name] as const)));
const sites = new Set(["thevalleydesk.org", "www.thevalleydesk.org"]);
const tags = new Map([...providers, ...Object.keys(sources).map(name => [name, name] as const)]);
const automated = /bot|crawler|spider|slurp|headless|preview|chatgpt-user|perplexity-user|claude-user|meta-external|elevenlabs|facebookexternalhit|thevalleydesk-|monitor|curl\/|wget\/|python-/i;

type LandingRequest = Request & { cf?: { verifiedBotCategory?: string; botManagement?: { verifiedBot?: boolean } } };
type LandingEnv = {
  AI_LANDINGS_ENABLED?: string;
  VALLEY_DESK_DB?: {
    prepare(sql: string): { bind(...args: string[]): { run(): Promise<{ success?: boolean }> } };
  };
};

function section(path: string) {
  if (path === "/") return "home";
  const match = /^\/discover\/(data|regional-data|institution|county|topic|publication|study)(?:\/|$)/.exec(path);
  if (match) return ["data", "regional-data"].includes(match[1]) ? "commons" : match[1];
  return /^\/discover(?:\/|$)/.test(path) ? "research" : "other";
}

/** One signal per qualifying document navigation, keeping activation evidence separate. Headers can be absent or forged. */
export function classifyLanding(request: LandingRequest, response: Response) {
  const h = request.headers;
  if (request.method !== "GET" || response.status !== 200 ||
      !/^text\/html(?:;|$)/i.test(response.headers.get("content-type") ?? "") ||
      h.get("sec-fetch-mode") !== "navigate" || h.get("sec-fetch-dest") !== "document" ||
      (h.has("sec-fetch-user") && h.get("sec-fetch-user") !== "?1") || !["cross-site", "none"].includes(h.get("sec-fetch-site") ?? "") ||
      h.has("x-valley-desk-fragment") || h.has("x-tvd-release-check") ||
      h.has("purpose") || h.has("sec-purpose") || !h.get("user-agent") || automated.test(h.get("user-agent")!) ||
      request.cf?.verifiedBotCategory || request.cf?.botManagement?.verifiedBot) return;
  const url = new URL(request.url);
  if (url.protocol !== "https:" || !sites.has(url.hostname) || url.port ||
      (url.pathname !== "/" && !/^\/discover(?:\/|$)/.test(url.pathname))) return;

  const raw = h.get("referer");
  let ref: string | undefined;
  if (raw) {
    if (h.get("sec-fetch-site") !== "cross-site") return;
    let source;
    try { source = new URL(raw); } catch { return; }
    if (source.protocol !== "https:" || source.port || source.username || source.password ||
        source.hostname === "thevalleydesk.org" || source.hostname.endsWith(".thevalleydesk.org")) return;
    ref = providers.get(source.hostname) ?? "other";
  }
  const values = url.searchParams.getAll("utm_source");
  const tag = values.length === 1 ? tags.get(values[0].toLowerCase()) : undefined;
  if (!ref && !tag) return;
  // A forwarded campaign link should not override the referring website.
  const signal = !ref ? "tag" : values.length === 0 ? "referrer" : tag === ref ? "both" : "conflict";
  return { provider: ref ?? tag!, signal, section: section(url.pathname),
    activation: h.has("sec-fetch-user") ? "reported" : "unknown" };
}

const increment = "INSERT INTO ai_landings(day,provider,signal,section,activation,arrivals) VALUES(?,?,?,?,?,1) " +
  "ON CONFLICT(day,provider,signal,section,activation) DO UPDATE SET arrivals=arrivals+1";

/** No separate read request, client identifiers, raw addresses, query strings or changes to the response. */
export function measureLanding(request: LandingRequest, response: Response, env: LandingEnv,
  ctx?: { waitUntil(task: Promise<unknown>): void }) {
  if (env.AI_LANDINGS_ENABLED !== "true" || !ctx?.waitUntil) return;
  const failed = () => console.warn("ai_landing_counter_failed");
  try {
    const event = classifyLanding(request, response);
    if (!event) return;
    const db = env.VALLEY_DESK_DB;
    if (!db) return failed();
    const day = new Date().toISOString().slice(0, 10);
    ctx.waitUntil(db.prepare(increment).bind(day, event.provider, event.signal, event.section, event.activation)
      .run().then(result => { if (result.success !== true) failed(); }).catch(failed));
  } catch { failed(); }
}
