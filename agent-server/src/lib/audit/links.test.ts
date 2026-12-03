import { test } from "node:test";
import assert from "node:assert/strict";
import { checkLinks } from "./links.js";
import { extractFacts, auditFacts, type AuditPage } from "./checks.js";
import { fetchFieldData, issuesFromField } from "./crux.js";

const ORIGIN = "https://example.com";
const html = `<!doctype html><html><body><a href="/gone">g</a><a href="/ok">o</a><a href="https://other.example/dead">d</a><a href="https://wall.example/">w</a><img src="/missing.png"></body></html>`;
const home: AuditPage = { url: ORIGIN + "/", status: 200, finalUrl: null, html, bytes: html.length, ms: 10 };

const fake = (async (url: string) => {
  const status = /gone|dead|missing/.test(url) ? 404 : /wall/.test(url) ? 403 : 200;
  const r = new Response("ok", { status });
  Object.defineProperty(r, "url", { value: url.replace("http://", "https://") });
  return r;
}) as unknown as typeof fetch;

test("broken links and images are found; a server refusing robots is not called broken", async () => {
  const facts = extractFacts([home]);
  const site = { origin: ORIGIN, robotsTxt: null, sitemapUrls: null };
  const run = await checkLinks(facts, site, undefined, fake, 0);
  assert.deepEqual(run.broken.map((b) => [b.kind, b.url]).sort(), [["external", "https://other.example/dead"], ["image", ORIGIN + "/missing.png"], ["internal", ORIGIN + "/gone"]]);
  assert.deepEqual(run.issues.map((i) => i.id).sort(), ["broken-external-link", "broken-image", "broken-internal-link"]);
  const result = auditFacts(facts, site, { issues: run.issues, skippedReason: null });
  assert.ok(result.issues.every((i) => i.category !== "Other"));
});

test("real-visitor data: missing key and quiet sites are said in words, slow sites are findings", async () => {
  assert.equal((await fetchFieldData(ORIGIN, "")).status, "not-configured");
  assert.equal((await fetchFieldData(ORIGIN, "k", (async () => new Response("{}", { status: 404 })) as any)).status, "no-data");
  const body = { record: { metrics: { largest_contentful_paint: { percentiles: { p75: 4100 }, histogram: [{ density: 0.4 }, {}, { density: 0.3 }] }, cumulative_layout_shift: { percentiles: { p75: "0.02" } } } } };
  const f = await fetchFieldData(ORIGIN, "k", (async () => new Response(JSON.stringify(body))) as any);
  assert.deepEqual(f.lcp, { p75: 4100, good: 40, poor: 30 });
  assert.deepEqual(issuesFromField(ORIGIN, f).map((i) => i.id), ["field-lcp"]);
});
