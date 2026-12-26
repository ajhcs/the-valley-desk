// Routes for AI-assistant access: the MCP endpoint, its server card, the setup page and the
// ChatGPT domain-verification file.
import { noProjects } from "../ingest/public-directory-data";
import { directoryNav } from "../ingest/public-directory-kinds";
import { renderDirectoryPage } from "../ingest/public-directory-page";
import { contactLink, html } from "../ingest/public-directory-ui";
import { directoryApiRoutes, directoryPageSize, directoryQueryParameters, openApiPath } from "../ingest/public-directory-openapi";
import { legacyVersions, maxRequestBytes, modernVersion, serveMcp, serverInfo } from "./mcp";
import { definitionsFor, limits, toolDefinitions } from "./tools";

export const connectPath = "/discover/connect";
export const mcpPath = "/mcp";
const cardPath = mcpPath + "/server-card";
const challengePath = "/.well-known/openai-apps-challenge";
const termsPath = "/discover/terms";
const summary = "Search healthcare research and regional public data for the Delaware Valley from Claude, ChatGPT, other AI assistants or the JSON API.";
// Also the MCP Registry description (ops/mcp-registry/server.json), which allows 100 characters.
export const serverDescription = "Search healthcare research and regional public data for the nine-county Delaware Valley. Read-only.";

export const isAssistantPath = (path: string) =>
  [mcpPath, cardPath, connectPath, challengePath, termsPath].includes(path.replace(/(.)\/$/, "$1"));

type Env = {
  VALLEY_DESK_DB?: ConstructorParameters<typeof Object>[0];
  PUBLICATIONS_PUBLIC_ENABLED?: string;
  OPENAI_APPS_CHALLENGE?: string;
  MCP_RATE_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  VALLEY_DATA_DB?: ConstructorParameters<typeof Object>[0];
  CF_VERSION_METADATA?: { id?: string };
};

// MCP Server Card (SEP-2127), served beside the endpoint it describes.
export const serverCard = (origin: string) => ({
  $schema: "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
  name: "org.thevalleydesk/directory",
  version: serverInfo.version,
  title: serverInfo.title,
  description: serverDescription,
  websiteUrl: origin + connectPath,
  repository: { url: "https://github.com/ajhcs/the-valley-desk", source: "github" },
  remotes: [{ type: "streamable-http", url: origin + mcpPath, supportedProtocolVersions: [modernVersion, ...legacyVersions] }],
});

function connectPage(origin: string, tools: Awaited<ReturnType<typeof definitionsFor>>) {
  const endpoint = origin + mcpPath;
  const code = (value: string) => `<pre><code>${html(value)}</code></pre>`;
  const json = (value: unknown) => code(JSON.stringify(value, null, 2));
  return `<article class="frame page prose-page">
    <nav class="breadcrumb" aria-label="Directory breadcrumb"><a href="/discover/works">Research directory</a></nav>
    <h1>Connect an AI assistant</h1>
    <p class="prose-intro">Search the directory’s healthcare research and regional public data from the assistant you already use. The Valley Desk runs a public, read-only <a href="https://modelcontextprotocol.io/">Model Context Protocol</a> server. It needs no account or key, and the assistant runs on your own subscription and device. Developers can read the same records from the <a href="#rest">JSON API</a>.</p>
    <section class="desk-address">
      <h2>Server address</h2>
      <div class="desk-endpoint">${code(endpoint)}<button type="button" data-copy-text="${html(endpoint)}">Copy address</button></div>
      <nav class="desk-jumps" aria-label="Choose a client">
        <a href="#claude">Claude</a><a href="#chatgpt">ChatGPT</a><a href="#other">Editors and other clients</a><a href="#sheets">Google Sheets</a><a href="#rest">JSON API</a>
      </nav>
      <p>Try asking “Which research listings about diabetes name Camden County?” <a href="/discover/works?q=diabetes&amp;county=camden">See the same search on The Valley Desk</a>.</p>
      <details class="desk-protocol"><summary>Protocol details</summary>
        <p>Streamable HTTP, no sign-in. Protocol revisions ${[modernVersion, ...legacyVersions].join(", ")}.</p>
        <p><a href="#tools">Tools</a> · <a href="#limits">Limits</a> · <a href="#in-browser">In-browser agents</a> · <a href="#privacy">Privacy</a></p>
      </details>
    </section>
    <section id="claude">
      <h2>Claude</h2>
      <p>In Claude on the web or desktop, open <strong>Customize</strong>, then <strong>Connectors</strong>, choose <strong>Add custom connector</strong>, name it The Valley Desk and paste the server address. Choose no sign-in when asked.</p>
      <p>In Claude Code:</p>
      ${code(`claude mcp add --transport http valley-desk ${endpoint}`)}
    </section>
    <section id="chatgpt">
      <h2>ChatGPT</h2>
      <p>On chatgpt.com, open <strong>Plugins</strong>, choose <strong>Add custom MCP server</strong>, paste the server address as the connection URL and choose no authentication. Custom servers depend on your ChatGPT plan and workspace settings.</p>
    </section>
    <section id="other">
      <h2>Other assistants and editors</h2>
      <p>VS Code, in <code>.vscode/mcp.json</code>:</p>
      ${json({ servers: { "valley-desk": { type: "http", url: endpoint } } })}
      <p>Cursor, in <code>.cursor/mcp.json</code>:</p>
      ${json({ mcpServers: { "valley-desk": { url: endpoint } } })}
      <p>A client that only starts local servers can bridge to the address with <code>mcp-remote</code>:</p>
      ${json({ mcpServers: { "valley-desk": { command: "npx", args: ["-y", "mcp-remote", endpoint] } } })}
    </section>
    <section id="tools">
      <h2>What an assistant can do</h2>
      <p>Ask “What changed between the two Philadelphia overdose estimates?” Use <code>find_editions</code> with <code>{"id":"overdoses"}</code> to compare dated <a href="/discover/data/answers">research answers</a>. Search <a href="/discover/data/graphics">graphics</a> with <code>{"kind":"graphic","q":"hospital"}</code>. Each finding includes its scope, source and evidence downloads.</p>
      <details class="desk-protocol"><summary>Available tools (${tools.length})</summary>
      <dl class="definition-list definition-list-stacked">${tools
        .map((tool) => `<div><dt><code>${html(tool.name)}</code> · ${html(tool.title)}</dt><dd>${html(tool.description)}<details><summary>Arguments and result format</summary>${json({ input: tool.inputSchema, output: tool.outputSchema })}</details></dd></div>`)
        .join("")}</dl></details>
      <p>Results carry their Valley Desk URL and relevant dates. Research listings include a <a href="/discover/methodology#regional-evidence">Verified or Listed</a> evidence label. Removed listings are never returned. If removal records cannot be read, the tools return an error and no records, as the pages do.</p>
    </section>
    <section id="limits">
      <h2>Limits</h2>
      <p>Directory searches return up to ${limits.pageSize} to a page, up to page ${limits.maxPage.toLocaleString("en")}. Requests are limited to ${Math.round(maxRequestBytes / 1024)} KiB. Directory searches and hospital history pages allow ${Math.round(limits.resultBytes / 1000)} kB of structured data. Large pages may use summaries. The full response includes a second copy as text. Keep page size and filters fixed when paging and restart after a data update. Other tools specify their own limits. Bylines show the first ${limits.bylineNames} names. Tool calls are limited to 60 a minute per IP address. Listing counts in the two list tools can lag by up to ${limits.facetMemoMs / 60_000} minutes. Responses are not cached. The tools search research listings and regional data resources. They do not search by author.</p>
    </section>
    <section id="sheets">
      <h2>Open the county workbook in Google Sheets</h2>
      <p><a download href="/data-answers/county-coverage/2025/places.xlsx">Download CDC PLACES 2025 (XLSX)</a> for all nine counties. This snapshot does not refresh. You can use it without an assistant.</p>
      <ol>
        <li>In a blank Google Sheet, choose <strong>File → Import → Upload</strong> and select <code>places.xlsx</code>.</li>
        <li>Choose <strong>Create new spreadsheet</strong>, then <strong>Import data</strong>. Open the new spreadsheet.</li>
        <li>On the <strong>Sleep</strong> tab, compare cell <strong>E9</strong> with <a href="/discover/data/answers/county-coverage/2025?indicator=SLEEP&amp;form=AgeAdjPrv&amp;county=42101#estimate">Philadelphia’s short sleep estimate</a>. The cell should read 42.7. The age-adjusted estimate for adults sleeping less than seven hours a day was 42.7% in the 2022 survey.</li>
        <li>Cells <strong>F9</strong> and <strong>G9</strong> give the 95% confidence interval, 38.6% to 46.6%. Open <strong>H9</strong> for the CDC row and <strong>I9</strong> for the Desk release record. Save the release ID with your citation.</li>
      </ol>
      <p>The workbook’s “unverified” note dates from publication. We later checked a Google Sheets import and matched all 13,582 cells and 762 link targets. On the <strong>Grid</strong> tab, leave missing estimates blank. A blank does not mean zero.</p>
    </section>
    ${restSection(origin)}
    <section id="in-browser">
      <h2>In-browser agents</h2>
      <p>Directory pages offer the same tools to browser agents through the WebMCP proposal (<code>document.modelContext</code>) where the browser supports it. Pages work the same without it and without JavaScript.</p>
    </section>
    <section id="privacy">
      <h2>Privacy</h2>
      <p>The server asks for a search and nothing about you. It has no accounts, cookies or sign-in, and it does not receive your conversation. Your assistant sends only the tool inputs it chooses, such as search words and filters.</p>
      <p>The Valley Desk does not write tool inputs or results to its logs or database, and does not sell or share them. Our host, Cloudflare, processes each request to deliver it, including the IP address it came from, and keeps standard request logs (time, address requested, response status, country and client software) for a few days for reliability and abuse prevention. To limit abuse, tool calls are counted per IP address for one minute at a time. MCP sends search words in the request body. A GET request to the JSON API puts search words and filters in the URL, where they can appear in logs and browser history. Keep personal information out of searches.</p>
      <p>Results are public directory records. Your assistant’s provider handles your conversation under its own terms. ${contactLink("Email the directory team", undefined, "Valley Desk assistant access")} with questions or a removal request.</p>
      <p><a href="${termsPath}">Terms of use</a></p>
    </section>
  </article>`;
}

/** The JSON API, described from the same tables as the OpenAPI document. */
function restSection(origin: string) {
  const code = (value: string) => `<pre><code>${html(value)}</code></pre>`;
  const routes = directoryApiRoutes
    .map((route) => `<div><dt><code>GET ${html(route.path)}</code></dt><dd>${html(route.summary)}.</dd></div>`)
    .join("");
  const parameters = directoryQueryParameters
    .map((parameter) => `<div><dt><code>${html(parameter.name)}</code></dt><dd>${html(parameter.description)}</dd></div>`)
    .join("");
  const hospitalReport = new URLSearchParams({ filters: JSON.stringify({ op: "and", content: [
    { op: "in", content: { field: "dataset_id", value: ["regional:cms-hospital-cost-report-2024", "regional:cms-hospital-cost-report-history"] } },
    { op: "in", content: { field: "other", value: ["824835", "report 824835"] } },
    { op: "=", content: { field: "geo_id", value: "facility:390111" } },
    { op: "=", content: { field: "period", value: "2024-07-01/2025-06-30" } },
  ] }) });
  return `<section id="rest">
      <h2>JSON API</h2>
      <p>The <a href="${openApiPath}">OpenAPI 3.1 description</a> covers the research directory and Data Commons. Both are read-only and need no key. Start with the <a href="/api/data/v1">Data Commons index</a> for examples. For complex filters, send a JSON body by <code>POST</code> to <code>/api/data/v1/observations</code> or <code>/api/data/v1/places</code>.</p>
      <p>Directory responses include <code>Access-Control-Allow-Origin: *</code> and support <code>OPTIONS</code> preflight. The directory checks removals on every request. The optional Commons filing index requires a same-origin browser request. See <a href="/llms.txt">llms.txt</a> for the machine-readable guide.</p>
      <p>For insurance by poverty level, try <a href="/api/data/v1/answers?q=uninsured+poverty"><code>GET /api/data/v1/answers?q=uninsured+poverty</code></a>. The county CSV gives both counts, their Census table lines and the share. Choose an edition from <code>questions[].editions</code> to cite its data. A <a href="/api/data/v1/search?q=uninsured+poverty">keyword search</a> without county or kind filters may also suggest <code>related_editions</code>. These tables stay outside the dataset totals.</p>
      <details class="desk-protocol" id="hospital-report"><summary>Find a hospital cost report by its CMS report number</summary>
        <p><a href="/api/data/v1/observations?${html(hospitalReport.toString())}">Read report 824835 in the annual and historical files</a>. In <code>other</code>, the 2024 file uses <code>824835</code> and the history file uses <code>report 824835</code>. If you only have a report number, filter both datasets by both forms. This example also narrows the search to provider 390111 and the year ending June 30, 2025. Several locations can share a report.</p>
        <p>In the history file, compare <code>patient-care-net-income</code> with <code>net-income-all-sources</code>. Follow each row’s <code>provenance</code> link to check that measure’s revisions. A change to one figure can leave the other untouched.</p>
      </details>
      <p>Read dated findings at <a href="/api/data/v1/answers"><code>GET /api/data/v1/answers</code></a> and <a href="/api/data/v1/graphics"><code>GET /api/data/v1/graphics</code></a>. Follow an edition’s <code>api</code> link for a citation. Answer records list evidence files. Each graphic includes its opening data and a manifest with checksums.</p>
      <details class="desk-protocol"><summary>Directory routes, query parameters and responses</summary>
      <h3>Routes</h3>
      <dl class="definition-list definition-list-stacked">${routes}</dl>
      <p>Put a percent-encoded directory id in place of <code>{id}</code>. A removed record returns 410, and an unknown id 404. If removal records cannot be read, every route returns 503 and no records.</p>
      <h3>Query parameters</h3>
      <p>The search routes accept these parameters. Only <code>/api/directory/listings</code> reads <code>kind</code>; the other search routes have a fixed kind.</p>
      <dl class="definition-list definition-list-stacked">${parameters}</dl>
      <h3>Responses</h3>
      <p>A search route returns ${directoryPageSize} records a page. The page size is fixed. Increase <code>page</code> until you reach <code>total_pages</code>. Stop there even if the last page is full. Higher page numbers repeat that page.</p>
      <p>Each page includes <code>page</code>, <code>page_size</code>, <code>total</code> and <code>record_total</code>. Normally <code>total</code> counts versions of one paper once. When <code>total_is_lower_bound</code> is true, counting stopped at 2,000 matching records. That number cannot tell you how many distinct works matched. For a full count on searches that support it, use <code>sort=activity</code>.</p>
      <p>Read <code>listings</code> from <code>/api/directory/listings</code>. Each entry has a <code>kind</code> and a <code>record</code>. Other searches return <code>publications</code>, <code>studies</code>, <code>datasets</code> or <code>regional_data</code>. Single records use <code>project</code>, <code>publication</code>, <code>study</code>, <code>dataset</code> or <code>regional_data</code>. Errors include a code in <code>error</code>.</p>
      <p>Records carry their source dates: <code>published</code>, <code>pushed</code>, <code>last_updated</code>, <code>released</code> and <code>publisher_updated</code>. <code>added</code> is the date a record was added to the directory, not a source date.</p>
      ${code(`curl '${origin}/api/directory/listings?q=sepsis&county=philadelphia&date_from=2025&sort=activity'`)}
      </details>
    </section>`;
}

function termsPage() {
  return `<article class="frame page prose-page">
    <nav class="breadcrumb" aria-label="Directory breadcrumb"><a href="/discover/works">Research directory</a></nav>
    <h1>Terms of use</h1>
    <p class="prose-intro">The Valley Desk is a public directory for discovering healthcare research connected to the Delaware Valley. These terms apply to the directory and its read-only assistant server.</p>
    <h2>Research records</h2>
    <p>Use the source linked on each listing to confirm the details. Listings can change as source records are corrected or updated. The directory is for research discovery. It does not provide medical advice.</p>
    <h2>Reuse</h2>
    <p>You may link to directory records and cite them. Papers, software and other material linked from the directory are subject to their own licenses and terms. Automated clients must respect the site’s crawl rules and request limits.</p>
    <h2>Contact</h2>
    <p>${contactLink("Email the directory team", undefined, "Valley Desk terms of use")} with questions, corrections or removal requests. The <a href="${connectPath}#privacy">privacy statement</a> describes how the assistant server handles requests.</p>
  </article>`;
}

export async function serveAssistantAccess(request: Request, env: Env, origin: string, nonce?: string): Promise<Response> {
  const path = new URL(request.url).pathname.replace(/(.)\/$/, "$1");
  if (path === mcpPath) {
    return serveMcp(request, {
      db: env.VALLEY_DESK_DB as never,
      dataDb: env.VALLEY_DATA_DB as never,
      origin,
      publicationsEnabled: env.PUBLICATIONS_PUBLIC_ENABLED === "true",
      limiter: env.MCP_RATE_LIMITER,
    });
  }
  const head = request.method === "HEAD";
  if (request.method !== "GET" && !head) {
    return new Response(null, { status: 405, headers: { allow: "GET, HEAD", "cache-control": "no-store" } });
  }
  const send = (body: string, headers: Record<string, string>, status = 200) => new Response(head ? null : body, { status, headers });
  if (path === cardPath) {
    return send(JSON.stringify(serverCard(origin)), {
      "content-type": "application/mcp-server-card+json",
      "access-control-allow-origin": "*",
      "cache-control": "public, max-age=3600",
    });
  }
  if (path === challengePath) {
    // ChatGPT domain verification: the exact token from the submission portal, as plain text.
    const token = env.OPENAI_APPS_CHALLENGE?.trim();
    return token && /^[\w.~+/=-]{8,512}$/.test(token)
      ? send(token, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" })
      : send("Not found", { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" }, 404);
  }
  const terms = path === termsPath;
  const title = terms ? "Terms of use" : "Connect an AI assistant";
  const description = terms ? "Terms for using The Valley Desk research directory and assistant server." : summary;
  const pagePath = terms ? termsPath : connectPath;
  const tools = terms ? toolDefinitions : await definitionsFor({
    db: env.VALLEY_DESK_DB as never,
    dataDb: env.VALLEY_DATA_DB as never,
    origin,
    publicationsEnabled: env.PUBLICATIONS_PUBLIC_ENABLED === "true",
  });
  const page = renderDirectoryPage(
    {
      kind: "research",
      title,
      summary: description,
      path: pagePath,
      content: terms ? termsPage() : connectPage(origin, tools),
      schema: { "@type": "WebPage", name: title, url: origin + pagePath, description },
    },
    noProjects,
    origin,
    nonce,
    head ? {} : await directoryNav(env.VALLEY_DESK_DB as never, env.PUBLICATIONS_PUBLIC_ENABLED === "true", Boolean(env.VALLEY_DATA_DB)),
    env.CF_VERSION_METADATA?.id,
  );
  return send(page, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "cdn-cache-control": "no-store" });
}
