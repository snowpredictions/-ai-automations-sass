import { test } from "node:test";
import assert from "node:assert/strict";
import { auditFacts, extractFacts, type AuditPage, type SiteContext } from "./checks.js";
import { adoptOrigin, rehost, resolveOrigin } from "./siteHost.js";

const REAL = "https://www.shop.test";
const answer = (url: string) => (async () => Object.defineProperty(new Response("x"), "url", { value: url })) as unknown as typeof fetch;

test("only another spelling of the same site is adopted", async () => {
  assert.equal(await resolveOrigin("https://shop.test", answer(REAL + "/")), REAL);
  assert.equal(await resolveOrigin("https://shop.test", answer("https://parked.example/")), "https://shop.test");
  assert.equal(rehost("http://shop.test/a?b=1", REAL), REAL + "/a?b=1");
  assert.equal(rehost(REAL + "/a", REAL), null);
  assert.equal(rehost("https://other.test/a", REAL), null);
});

test("a sitemap and links on the wrong spelling are one finding each, not a redirect per page", () => {
  const page = (path: string): AuditPage => ({ url: REAL + path, status: 200, finalUrl: null, bytes: 100, ms: 50, html: `<!doctype html><html lang="en"><head><title>A page about ${path} things</title></head><body><h1>${path}</h1><a href="https://shop.test/">home</a><a href="https://shop.test/b">b page</a></body></html>` });
  const site: SiteContext = { origin: REAL, robotsTxt: null, sitemapUrls: ["https://shop.test/", "https://shop.test/b"] };
  const facts = extractFacts([page("/"), page("/b")]);
  const found = adoptOrigin(site, facts, REAL);
  assert.deepEqual(found.map((i) => [i.id, i.count]), [["sitemap-wrong-host", 1], ["links-wrong-host", 2]]);
  const r = auditFacts(facts, site, { issues: found, skippedReason: null });
  const ids = r.issues.map((i) => i.id);
  for (const id of ["redirect-chain", "sitemap-bad-page", "orphan-page"]) assert.ok(!ids.includes(id), id);
  assert.equal(r.issues.find((i) => i.id === "links-wrong-host")!.category, "Internal Linking");
});
