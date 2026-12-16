import impact from "../content/impact.json";
import { browsePath, counties, directoryCatalog, methodPath } from "./public-directory-data";
import { renderDirectoryPage, type DirectoryNav } from "./public-directory-page";
import { dataCommonsPath, datasetsPath, newPath, type ListingKind } from "./public-directory-research";
import { count, html } from "./public-directory-ui";
import { readCoverage, utcDay, type Coverage, type ImpactEnv } from "./public-impact-data";
import { fundingDisplay, statRow } from "./public-impact-funding";
import { readTraffic, type AnalyticsEnv, type Traffic } from "./public-impact-traffic";
import { impactPath, supportOpen, supportPath } from "./public-support-data";

const reportPath = impactPath + "/report";
const feedPath = impactPath + "/updates.xml";
const name = "Impact & Sustainability";
const summary = "The Valley Desk maintains a public research directory and healthcare data tools for nine Delaware Valley counties. Anyone can search the listings, compare measures and use our public APIs for free.";
const dates = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const when = (day: string) => dates.format(new Date(day + "T00:00Z"));
const period = ({ from, through }: { from: string; through: string }) =>
  dates.formatRange(new Date(from + "T00:00Z"), new Date(through + "T00:00Z"));
const kinds: [ListingKind, string, string][] = [
  ["publication", "Research publications", browsePath + "?kind=publication"],
  ["study", "Clinical studies", browsePath + "?kind=study"],
  ["project", "Software projects", browsePath + "?kind=project"],
  ["dataset", "Research datasets", datasetsPath + "?kind=dataset"],
];

function numbers({ totals, institutions, hospitals, week }: Coverage) {
  const top = kinds.flatMap(([id, label, href]) => {
    const n = totals[id];
    return n == null ? [] : [`<li><a href="${href}"><strong>${count(n)}</strong><span>${label}</span></a></li>`];
  });
  const regional = totals["regional-data"];
  return `<section class="impact-numbers" aria-labelledby="by-numbers">
    <h2 id="by-numbers">The Valley Desk by the numbers</h2>
    ${top.length ? `<ul class="impact-figures">${top.join("")}</ul>` : '<p>Research totals are temporarily unavailable.</p>'}
    <div class="impact-pair impact-extent">
      <dl class="impact-rows">
        ${regional != null ? statRow(`<a href="${datasetsPath}?kind=regional-data">Regional datasets</a>`, count(regional)) : ""}
        ${hospitals != null ? statRow(`<a href="${dataCommonsPath}?view=hospital-coverage">Inpatient hospital sites</a>`, count(hospitals)) : ""}
        ${statRow('<a href="/#home-counties-title">Counties covered</a>', count(counties.length))}
        ${institutions != null ? statRow("Institutions represented", count(institutions)) : ""}
      </dl>
      ${week ? `<section class="impact-week" aria-label="Weekly activity">
        <strong>${count(week.listings)}</strong>
        <p>${week.listings === 1 ? "listing" : "listings"} added or updated in the past week</p>
        <p class="impact-note">${period(week)} UTC · ${count(week.additions)} added to the directory</p>
        <a href="${newPath}">What’s new</a>
      </section>` : ""}
    </div>
    <details class="impact-method"><summary>How we count listings and institutions</summary>
      <p>We count public listings once per work within each collection. A linked preprint and journal article count as one publication. An institution and one of its schools can each have a profile. We count profiles with listings, regardless of funding.</p>
      ${week ? `<p>The past seven complete UTC days include <a href="${browsePath}?added_from=${week.from}&amp;added_to=${week.through}">new directory entries</a> and <a href="${browsePath}?date_from=${week.from}&amp;date_to=${week.through}">activity reported by the source</a>. The latter can be a publication date, code change, study update or data release. We include a work if any of its versions qualify, count it once and require a full date.</p>` : ""}
      ${hospitals != null ? "<p>Hospital counts refer to physical inpatient sites. A system can run several sites and a single price file can cover more than one.</p>" : ""}
      <p><a href="${methodPath}">Read the listing and evidence rules</a></p>
    </details>
  </section>`;
}

function usage(traffic?: Traffic) {
  return `<section id="usage" aria-labelledby="usage-title"><h2 id="usage-title">How the site is used</h2>
    ${traffic ? `<p class="impact-note">Cloudflare estimates · ${period(traffic)} UTC</p>
      <dl class="impact-rows">
        ${traffic.searches != null ? statRow("Research searches submitted", count(traffic.searches)) : ""}
        ${traffic.api != null ? statRow("Successful API requests", count(traffic.api)) : ""}
        ${traffic.crawlers != null ? statRow("Verified AI crawler requests", count(traffic.crawlers)) : ""}
        ${traffic.overlap != null ? statRow("Requests in both groups", count(traffic.overlap)) : ""}
      </dl>
      <p class="impact-note">Requests can come from people or software. The API and crawler counts overlap.</p>
      <p>${traffic.visitors ? `<strong>${count(traffic.visitors.n)} estimated human visitors</strong> · ${period({ from: traffic.visitors.from, through: traffic.through })} UTC` :
        "We don’t yet have a reliable monthly count of human visitors."}
        ${traffic.searches == null ? " Search totals are also unavailable." : ""}</p>
      <details class="impact-method"><summary>What counts as a request?</summary>
        <p>We count successful GET requests (HTTP 2xx) to the directory and Data Commons APIs. Cloudflare’s verified AI Crawler category includes requests across the site, including failed requests. AI search and assistant traffic have separate classifications.</p>
        ${traffic.searches != null ? "<p>Searches count explicit submissions of a nonempty query in a browser. Opening a page or changing a filter alone doesn’t count. Automated submissions are possible.</p>" : ""}
        ${traffic.visitors ? "<p>We count browsers with a click, tap or key press and a likely human classification from Cloudflare, once per UTC month. A person can use several browsers, and people can share devices. The browser stores the month without an identifier.</p>" : ""}
        <p><a href="https://developers.cloudflare.com/analytics/graphql-api/sampling/">About Cloudflare sampling</a> · <a href="https://developers.cloudflare.com/bots/concepts/bot/verified-bots/">Verified bot categories</a></p>
      </details>` : "<p>We don’t have a verified traffic report for this period.</p>"}
  </section>`;
}

function updates(nav: DirectoryNav, now: Date, report = false) {
  const current = utcDay(now);
  const quarters = new Map<string, typeof impact.updates>();
  for (const entry of impact.updates) {
    if (entry.date > current || report && !entry.date.startsWith(current.slice(0, 4))) continue;
    const quarter = ["January–March", "April–June", "July–September", "October–December"][Math.floor((Number(entry.date.slice(5, 7)) - 1) / 3)];
    const period = quarter + " " + entry.date.slice(0, 4);
    quarters.set(period, [...(quarters.get(period) ?? []), entry]);
  }
  return `<section class="impact-reports" id="updates" aria-labelledby="reports-title">
    <h2 id="reports-title">${report ? "Quarterly updates" : "Reports and updates"}</h2>
    ${report ? "" : `<div class="support-actions"><a href="${reportPath}" download>Download the ${current.slice(0, 4)} impact report to date</a>
      <a href="${feedPath}">Quarterly updates by RSS</a><a href="/discover/suggest?type=dataset#suggest">Suggest a public dataset</a></div>`}
    ${[...quarters].map(([quarter, items]) => `<h3>${quarter}</h3><ul>${items.map(item =>
      `<li id="update-${html(item.id)}"><time datetime="${item.date}">${when(item.date)}</time><div><strong>${nav.commons ? `<a href="${html(item.path)}">${html(item.title)}</a>` : html(item.title)}</strong>
      <p>${html(item.text)}</p></div></li>`).join("")}</ul>`).join("")}
  </section>`;
}

function feed(origin: string, now: Date) {
  const items = impact.updates.filter(item => item.date <= utcDay(now)).map(item => {
    const link = html(origin + impactPath + "#update-" + item.id);
    return `<item>
      <guid>${link}</guid><title>${html(item.title)}</title><link>${link}</link>
      <description>${html(item.text)}</description><pubDate>${new Date(item.date + "T00:00Z").toUTCString()}</pubDate>
    </item>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>
    <title>The Valley Desk · Quarterly updates</title><link>${html(origin + impactPath)}#updates</link>
    <description>New public datasets and tools for the Delaware Valley.</description>${items.join("")}</channel></rss>`;
}

export function impactContent(coverage: Coverage, traffic: Traffic | undefined, nav: DirectoryNav, now: Date, report = false) {
  return `<article class="frame impact-page">
    <header class="impact-head">
      <h1>${report ? `The Valley Desk · ${now.getUTCFullYear()} impact report` : html(name)}</h1>
      ${report ? `<p>Year to date through ${when(utcDay(now))}. Coverage reflects the public directory on this date. Each activity measure shows its own reporting period.</p>` : ""}
      <p class="lede">${summary}</p>
    </header>
    ${numbers(coverage)}
    <div class="impact-pair impact-columns">
      <section id="costs" aria-labelledby="cost-title"><h2 id="cost-title">What support pays for</h2>
        <p>Your support helps us index new research, check records against their sources, maintain public datasets and process hospital price files.</p>
        ${fundingDisplay(true, impact.funding, now)}
        ${supportOpen() && !report ? `<a class="button primary" href="${supportPath}">Support The Valley Desk</a>` : ""}
      </section>
      ${usage(traffic)}
    </div>
    ${updates(nav, now, report)}
    <p class="impact-policy">Everyone has the same access to our tools and data. Financial and in-kind support never affects inclusion, ranking or coverage.</p>
  </article>`;
}

// The downloadable report has no external assets. Use absolute source links
// and group the first sheet by coverage and costs, the second by usage and releases.
const reportStyles = `
  *{box-sizing:border-box}
  body{color:#1c1b19;font:16px/1.46 Arial,sans-serif;font-variant-numeric:tabular-nums;max-width:51rem;margin:2rem auto;padding:0 1rem}
  h1,h2,h3{font-family:Georgia,serif;line-height:1.12;letter-spacing:-.02em;break-after:avoid}
  h1{font-size:2.35em;margin:0}h2{font-size:1.55em;border-top:2px solid;padding-top:.55em;margin:1.25em 0 .5em}
  h3{font-size:1.18em}a,strong{color:#1d2a8f}a{text-underline-offset:.15em}p,dl,ul{margin:.6em 0}
  .impact-head>p:first-of-type,.impact-note,time{font-size:.92em;color:#54524e}
  .impact-figures,.impact-reports ul{list-style:none;padding:0}
  .impact-figures,.impact-extent{display:grid;gap:1rem;grid-template-columns:repeat(2,minmax(0,1fr));align-items:center}
  .impact-figures{grid-template-columns:repeat(4,minmax(0,1fr));margin:1em 0}
  .impact-figures a{display:block;color:inherit;text-decoration:none}
  .impact-figures strong,.impact-week strong{display:block;font:700 2em/1.18 Georgia,serif}
  .impact-figures span{font-size:.93em}.impact-week{padding:.8em 1em;background:#eef1fc}
  .impact-week p{margin:.2em 0}.impact-week a{font-size:.94em}
  .impact-rows div{display:flex;gap:1em;justify-content:space-between;border-bottom:1px solid #dcd8ce;padding:.44em 0}
  .impact-rows dd{margin:0;font-weight:bold}
  .impact-reports li{border-top:1px solid #dcd8ce;padding:.9em 0;display:grid;grid-template-columns:8em 1fr}
  .impact-reports p{margin:.2em 0}.impact-policy{border-top:1px solid #dcd8ce;padding-top:1em}
  summary{font-weight:bold}details{font-size:.94em;margin-top:1em}
  .funding-total{font:1.2em Georgia,serif}progress{display:none}
  li,dl,details,.impact-week{break-inside:avoid}
  @media screen and (max-width:46rem){
    h1{font-size:1.85em}.impact-figures{grid-template-columns:repeat(2,minmax(0,1fr))}
    .impact-extent,.impact-reports li{grid-template-columns:1fr}
  }
  @media print{
    body{font-size:10.5pt;line-height:1.38;margin:0;padding:0;max-width:none;print-color-adjust:exact}
    .impact-figures{gap:.45em}.impact-figures span{font-size:.88em}
    #usage{break-before:page}#usage h2{margin-top:0}
    .impact-week,.impact-rows div,.desk-funding{break-inside:avoid}
    .funding-breakdown{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:1.5em}
    .funding-breakdown div{padding:.25em 0}
    .desk-funding:has(.funding-meter) .funding-total,.funding-meter{display:inline}
    .funding-meter{margin-left:.6em}
    summary{display:block;list-style:none}a{text-decoration:none}
  }`;

export async function handleImpact(
  request: Request, env: ImpactEnv & AnalyticsEnv, origin: string, nonce?: string,
  now = new Date(), waitUntil?: (work: Promise<unknown>) => void,
) {
  const path = new URL(request.url).pathname.replace(/\/$/, "");
  const report = path === reportPath;
  if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
  const headers = new Headers({ "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  if (path === feedPath) headers.set("content-type", "application/rss+xml; charset=utf-8");
  if (report) {
    // Keep Cloudflare's automatic analytics script out of the saved HTML.
    headers.set("cache-control", "no-store, no-transform");
    headers.set("content-disposition", `attachment; filename="valley-desk-impact-${utcDay(now)}.html"`);
    headers.set("x-robots-tag", "noindex");
  }
  if (request.method === "HEAD") return new Response(null, { headers });
  if (path === feedPath) return new Response(feed(origin, now), { headers });
  const [{ coverage, nav }, traffic] = await Promise.all([readCoverage(env, true, now), readTraffic(env, now, undefined, report ? undefined : waitUntil)]);
  const content = impactContent(coverage, traffic, nav, now, report);
  if (report) {
    const body = content.replaceAll('href="/', `href="${html(origin)}/`).replaceAll("<details ", "<details open ");
    return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
      <title>The Valley Desk · ${now.getUTCFullYear()} impact report</title><style>${reportStyles}</style></head>
      <body>${body}<p><a href="${html(origin + impactPath)}">Current figures and methods at thevalleydesk.org/impact</a></p></body></html>`, { headers });
  }
  return new Response(renderDirectoryPage({
    kind: "research", title: name, summary, path: impactPath, content, stylesheets: ["desk-impact.css"],
    feed: { title: "The Valley Desk quarterly updates", href: feedPath },
    schema: { "@type": "WebPage", name, url: origin + impactPath, isPartOf: { "@id": origin + "/#website" } },
  }, directoryCatalog, origin, nonce, nav, env.CF_VERSION_METADATA?.id), { headers });
}
