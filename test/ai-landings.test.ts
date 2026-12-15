import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { classifyLanding, measureLanding } from "../src/lib/ai-landings.ts";
import sources from "../src/lib/ai-sources.json" with { type: "json" };
import worker from "../worker.js";

const origin = "https://thevalleydesk.org";
const address = origin + "/discover/data?view=prices&query=private";
const navigation = {
  "sec-fetch-mode": "navigate", "sec-fetch-user": "?1", "sec-fetch-site": "cross-site",
  "sec-fetch-dest": "document", "user-agent": "Mozilla/5.0", referer: "https://chatgpt.com/c/private",
};
const landing = (extra = "", headers = {}) => new Request(address + extra, { headers: { ...navigation, ...headers } });
const html = new Response("page", { headers: { "content-type": "text/html; charset=utf-8" } });
const event = { provider: "chatgpt", signal: "referrer", section: "commons", activation: "reported" };

test("a tag does not count as a second referral or overrule a different host", () => {
  assert.deepEqual(classifyLanding(landing(), html), event);
  const missing = landing();
  missing.headers.delete("sec-fetch-user");
  assert.deepEqual(classifyLanding(missing, html), { ...event, activation: "unknown" });
  const tag = "&utm_source=chatgpt.com";
  assert.deepEqual(classifyLanding(landing(tag), html), { ...event, signal: "both" });
  assert.deepEqual(classifyLanding(landing(tag, { referer: "", "sec-fetch-site": "none" }), html), { ...event, signal: "tag" });
  for (const referer of ["https://chatgpt.com.fake.example", "https://news.example/?host=chatgpt.com"]) {
    assert.deepEqual(classifyLanding(landing(tag, { referer }), html), { ...event, provider: "other", signal: "conflict" });
  }
  assert.equal(classifyLanding(landing(tag + tag, { referer: "" }), html), undefined);
  assert.equal(classifyLanding(landing(tag + tag), html)?.signal, "conflict");
  for (const [provider, names] of Object.entries(sources)) for (const host of names) {
    assert.equal(classifyLanding(landing("", { referer: "https://" + host }), html)?.provider, provider);
  }
});

test("ignore automation, redirects, errors, non-pages, fragments, previews and internal navigations", () => {
  for (const referer of [origin, "https://www.thevalleydesk.org/", "https://chatgpt.com@fake.example/", "invalid"])
    assert.equal(classifyLanding(landing("", { referer }), html), undefined);
  for (const agent of ["GPTBot", "ChatGPT-User", "Perplexity-User", "ClaudeBot", "meta-externalagent", "TheValleyDesk-ReleaseCheck/1", "Elevenlabs", ""])
    assert.equal(classifyLanding(landing("", { "user-agent": agent }), html), undefined);
  for (const headers of [{ "sec-fetch-dest": "iframe" }, { "sec-fetch-site": "same-site" }, { purpose: "prefetch" },
    { "sec-fetch-user": "" }, { "sec-fetch-mode": "cors" }, { "X-Valley-Desk-Fragment": "results" }])
    assert.equal(classifyLanding(landing("", headers), html), undefined);
  for (const url of [origin + "/api/data", "https://other.example/", origin + "/ops"])
    assert.equal(classifyLanding(new Request(url, { headers: navigation }), html), undefined);
  for (const status of [204, 301, 404, 503])
    assert.equal(classifyLanding(landing(), new Response(null, { status, headers: html.headers })), undefined);
  assert.equal(classifyLanding(landing(), Response.json({})), undefined);
  assert.equal(classifyLanding(new Request(landing(), { method: "HEAD" }), html), undefined);
  assert.equal(classifyLanding(Object.assign(landing(), { cf: { verifiedBotCategory: "AI Crawler" } }), html), undefined);
});

test("the real Worker records only bounded aggregate dimensions on success, with no response dependency", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("migrations/0060_ai_landings.sql", "utf8"));
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil(p: Promise<unknown>) { pending.push(p); } };
  let fail = false;
  const env = { DIRECTORY_PUBLIC_ENABLED: "true", AI_LANDINGS_ENABLED: "false", VALLEY_DESK_DB: {
    prepare(sql: string) {
      return { all: async () => ({ results: [] }), bind: (...args: string[]) => ({
        all: async () => ({ results: [] }),
        async run() {
          if (fail) throw Error("private");
          assert.equal(args.length, 5);
          db.prepare(sql).run(...args);
          return { success: true };
        },
      }) };
    },
  } };
  const go = async () => {
    const req = new Request(origin + "/discover/connect?utm_source=chatgpt.com&q=private", { headers: navigation });
    const response = await worker.fetch(req, env, ctx);
    assert.equal(response.status, 200);
    assert.ok(response.headers.get("content-security-policy"));
    await Promise.all(pending);
  };
  const counts = () => db.prepare("SELECT * FROM ai_landings").all().map(x => ({ ...x }));
  await go();
  assert.deepEqual(counts(), []);
  env.AI_LANDINGS_ENABLED = "true";
  await go();
  await go();
  const rows = counts();
  assert.deepEqual(rows, [{ day: new Date().toISOString().slice(0, 10), provider: "chatgpt", section: "research", signal: "both", activation: "reported", arrivals: 2 }]);
  const warn = console.warn;
  const warnings: unknown[][] = [];
  try {
    console.warn = (...args) => warnings.push(args);
    fail = true;
    await go();
    measureLanding(landing(), html, { ...env, VALLEY_DESK_DB: { prepare() { throw Error("private"); } } }, ctx);
    assert.deepEqual(counts(), rows);
    assert.deepEqual(warnings, [["ai_landing_counter_failed"], ["ai_landing_counter_failed"]]);
  } finally { console.warn = warn; db.close(); }
});
