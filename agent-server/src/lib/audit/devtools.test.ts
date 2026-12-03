import { test } from "node:test";
import assert from "node:assert/strict";
import { issuesFromLab, parseConsole, parseLighthouse, parseNetwork, parseTrace, serverArgs, type PageLab } from "./devtools.js";

/* Shapes copied from chrome-devtools-mcp 1.15.0's real output (2026-12-03). */
const TRACE = `## Summary of Performance trace findings:
URL: https://www.wikipedia.org/

## insight set id: NAVIGATION_0

URL: https://www.wikipedia.org/
Metrics (lab / observed):
  - LCP: 2945 ms, event: (eventKey: r-8402, ts: 1752368836), nodeId: 434
  - LCP breakdown:
    - TTFB: 567\u00a0ms, bounds: {min: 1\u00b5s, max: 2\u00b5s}
    - Render delay: 2,378\u00a0ms, bounds: {min: 1\u00b5s, max: 2\u00b5s}
  - CLS: 0.12
Metrics (field / real users): n/a \u2013 no data for this page in CrUX
Available insights:
  - insight name: DOMSize
    description: A large DOM costs memory. [Learn how](https://developer.chrome.com/x).
    relevant trace bounds: {min: 1, max: 2}

## Details on call tree & network request formats:
  - insight name: NotReal
    description: prose
`;

test("the trace summary gives LCP, TTFB, CLS and the insights", () => {
  const m = parseTrace(TRACE);
  assert.deepEqual([m.lcpMs, m.ttfbMs, m.cls], [2945, 567, 0.12]);
  assert.deepEqual(m.insights, [{ name: "DOMSize", title: "The page has a very large number of elements", description: "A large DOM costs memory. Learn how." }]);
});

test("a trace of nothing measures nothing, never zero", () => {
  assert.deepEqual(parseTrace("## insight set id: NAVIGATION_0\n\nURL: about:blank\nMetrics (lab / observed):\n  - CLS: 0.00\n"), { lcpMs: null, ttfbMs: null, cls: null, insights: [] });
  assert.equal(parseTrace("garbage").lcpMs, null);
});

test("console and network text", () => {
  assert.deepEqual(parseConsole("## Console messages\nmsgid=1 [error] boom happened (1 args)\nmsgid=2 [warn] meh (1 args)"), { errors: 1, samples: ["boom happened"] });
  const n = parseNetwork("Showing 1-3 of 3 (Page 1 of 1).\nreqid=1 GET https://a.com/ [200]\nreqid=2 GET https://a.com/x.js [404]\nreqid=3 GET https://a.com/y [net::ERR_FAILED]");
  assert.equal(n.total, 3);
  assert.deepEqual(n.failed.map((f) => f.status), ["404", "net::ERR_FAILED"]);
});

test("lighthouse report: scores out of 100 and only real failures", () => {
  const s = parseLighthouse({
    categories: { accessibility: { score: 0.64, auditRefs: [{ id: "label" }, { id: "ok" }, { id: "info" }] }, seo: { score: null, auditRefs: [] } },
    audits: {
      label: { score: 0, scoreDisplayMode: "binary", title: "Labels", description: "x [y](z)", details: { items: [{ node: { snippet: "<input>" } }] } },
      ok: { score: 1, scoreDisplayMode: "binary" },
      info: { score: 0, scoreDisplayMode: "informative" },
    },
  });
  assert.equal(s.scores.accessibility, 64);
  assert.equal(s.scores.seo, null);
  assert.deepEqual(s.failed, [{ id: "label", category: "accessibility", title: "Labels", description: "x y", nodes: ["<input>"] }]);
});

test("the browser is always sandboxed behind our proxy, with Google telemetry off", () => {
  const args = serverArgs("http://127.0.0.1:1");
  for (const a of ["--isolated", "--headless", "--no-usage-statistics", "--no-performance-crux", "--proxyServer=http://127.0.0.1:1", "--chromeArg=--proxy-bypass-list=<-loopback>"]) assert.ok(args.includes(a), a);
});

test("lab findings only fire on measured numbers", () => {
  const p = (over: Partial<PageLab>): PageLab => ({ url: "u", ok: true, error: null, lcpMs: null, ttfbMs: null, cls: null, insights: [], console: null, requests: null, lighthouse: null, screenshot: null, ...over });
  assert.deepEqual(issuesFromLab([p({})]), []);
  assert.deepEqual(issuesFromLab([p({ lcpMs: 4000, cls: 0.3, ttfbMs: 900 })]).map((i) => i.id), ["slow-lcp", "layout-shift", "slow-server"]);
});

test("the cold load's insight set is read, not the blank page's before it", () => {
  const m = parseTrace([
    "## insight set id: NO_NAVIGATION", "", "URL: https://a.com/", "Metrics (lab / observed):", "  - CLS: 0.00",
    "## insight set id: NAVIGATION_1", "", "URL: https://a.com/", "Metrics (lab / observed):", "  - LCP: 3283 ms, event: x", "    - TTFB: 1,260 ms, bounds: x", "  - CLS: 0.02",
  ].join(String.fromCharCode(10)));
  assert.deepEqual([m.lcpMs, m.ttfbMs, m.cls], [3283, 1260, 0.02]);
});
