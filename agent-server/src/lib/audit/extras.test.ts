import { test } from "node:test";
import assert from "node:assert/strict";
import { auditSite, extractFacts, type AuditPage } from "./checks.js";
import { aiSearchHealth } from "./aiHealth.js";
import { fetchPageSpeed, parsePsi } from "./psi.js";
import { parseInspect } from "./devtools.js";
import { pickPages, readReply, suggestImprovements } from "./suggest.js";

const ORIGIN = "https://shop.test";
const page = (path: string, body: string, head = "<title>Old title for this page here</title>"): AuditPage => ({
  url: ORIGIN + path, status: 200, finalUrl: null, bytes: 500, ms: 100,
  html: `<!doctype html><html lang="en"><head><meta charset="utf-8">${head}</head><body>${body}</body></html>`,
});

test("an error costs a page that opens 25 points, not the whole page", () => {
  const r = auditSite([page("/", `<h1>Hi</h1><img src="http://cdn.test/a.png" alt="">`)], { origin: ORIGIN, robotsTxt: "User-agent: *\nDisallow:", sitemapUrls: [ORIGIN + "/"] });
  assert.ok(r.issues.some((i) => i.id === "mixed-content"));
  assert.ok(r.score > 0 && r.score <= 75, `got ${r.score}`);
});

test("AI Search Health averages only what was measured", () => {
  const facts = extractFacts([page("/", "<h1>Hi</h1><p>short</p>")]);
  const without = aiSearchHealth(facts, null)!;
  assert.deepEqual(without.parts.map((p) => p.id), ["indexable", "basics", "schema", "text"]);
  assert.equal(without.score, 25);
  assert.equal(aiSearchHealth(facts, [{ bot: "a", label: "a", allowed: true }])!.parts[0].pct, 100);
  assert.equal(aiSearchHealth([], null), null);
});

test("PageSpeed: parsed when it answers, a sentence and never the key when it does not", async () => {
  const run = parsePsi({ lighthouseResult: { categories: { performance: { score: 0.48 } }, audits: { "largest-contentful-paint": { numericValue: 4012.4 } } } })!;
  assert.deepEqual([run.score, run.lcpMs, run.tbtMs], [48, 4012, null]);
  assert.equal((await fetchPageSpeed(ORIGIN, "")).status, "not-configured");
  const refused = await fetchPageSpeed(ORIGIN, "SECRET", (async () => new Response(JSON.stringify({ error: { status: "PERMISSION_DENIED" } }), { status: 403 })) as typeof fetch);
  assert.equal(refused.status, "error");
  assert.match(refused.message!, /403/);
  assert.ok(!JSON.stringify(refused).includes("SECRET"));
});

test("what the in-page script returns is checked before it is believed", () => {
  const good = { rendered: { words: 3, h1: [] }, weight: { byType: [], largest: [] } };
  assert.equal(parseInspect("Script ran on page and returned:\n```json\n" + JSON.stringify(good) + "\n```")?.rendered.words, 3);
  assert.equal(parseInspect("```json\n{\"rendered\":1}\n```"), null);
  assert.equal(parseInspect("nothing"), null);
});

test("suggestions: unknown pages dropped, unchanged text not offered, long text cut at a word", () => {
  const facts = extractFacts([page("/b", "<h1>B</h1>"), page("/", "<h1>Welcome</h1>")]);
  const picked = pickPages(facts, [], ORIGIN);
  assert.equal(picked[0].page.url, ORIGIN + "/", "home page first");
  const read = readReply({
    pages: [
      { url: "https://evil.test/", title: "x" },
      { url: ORIGIN + "/", title: "Old title for this page here", description: "word ".repeat(80), h1: "A better heading", add: ["Prices", 5] },
    ],
    articles: [{ title: "How to choose", why: "Buyers ask" }, { why: "no title" }],
  }, picked);
  assert.equal(read.pages.length, 1);
  assert.equal(read.pages[0].next.title, null);
  assert.ok(read.pages[0].next.description!.length <= 165 && read.pages[0].next.description!.endsWith("word"));
  assert.deepEqual(read.pages[0].add, ["Prices"]);
  assert.equal(read.articles.length, 1);
});

test("a model that fails costs the suggestions, never the audit", async () => {
  const facts = extractFacts([page("/", "<h1>Hi</h1>")]);
  const r = await suggestImprovements(facts, { business: "", searches: [] }, (async () => { throw new Error("429"); }) as any);
  assert.equal(r.status, "error");
  assert.deepEqual(r.pages, []);
});
