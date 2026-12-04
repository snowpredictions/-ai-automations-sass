import { test } from "node:test";
import assert from "node:assert/strict";
import { aiFixesFor, diffRuns, formatMetric, jobFraction, PHASES, rate, splitIgnored, statistics, totalsOf, type Issue } from "./audit-view";

const issue = (id: string, severity: Issue["severity"], count = 1): Issue => ({ id, severity, count, what: id, fix: "", pages: [] });

test("issues are ordered by what to do first, and ignored ones are set aside, not lost", () => {
  const { open, hidden } = splitIgnored([issue("c", "info"), issue("b", "warn", 9), issue("a", "block"), issue("d", "warn", 2)], ["d"]);
  assert.deepEqual(open.map((i) => i.id), ["a", "b", "c"]);
  assert.deepEqual(hidden.map((i) => i.id), ["d"]);
});

test("comparing two runs", () => {
  const d = diffRuns([{ id: "a" }, { id: "b" }], [{ id: "b" }, { id: "c" }]);
  assert.deepEqual([d.fresh, d.fixed, d.still].map((x) => x.map((i) => i.id)), [["a"], ["c"], ["b"]]);
});

test("a missing measurement is never rated or printed as a number", () => {
  assert.equal(rate("lcp", null), "none");
  assert.equal(formatMetric("cls", undefined), "—");
  assert.deepEqual([rate("lcp", 2500), rate("lcp", 3000), rate("inp", 600)], ["good", "mid", "poor"]);
});

test("the progress bar only ever moves forward through the agent's phases", () => {
  const points = PHASES.flatMap((p) => [0, 5, 10].map((done) => jobFraction({ phase: p.id, done, total: 10, label: null, at: null })));
  assert.deepEqual(points, [...points].sort((a, b) => a - b));
});

test("statistics leave out what was not measured, and AI fixes answer only their own finding", () => {
  const page = (url: string, extra: object) => ({ url, status: 200, redirectedTo: null, ms: 100, error: null, ...extra });
  const charts = statistics([page("/a", { titleChars: 0 }), page("/b", { titleChars: 40 })]);
  assert.deepEqual(charts.find((c) => c.title === "Title length")!.rows.map((r) => r.n), [1, 0, 1, 0]);
  assert.deepEqual(charts.find((c) => c.title === "Words per page")!.rows, []);
  const s = { status: "ok" as const, message: null, articles: [], searches: [], pages: [{ url: "https://x.test/", now: { title: "old", description: "", h1: "h" }, next: { title: "new", description: "d", h1: null }, why: "", add: [] }] };
  const found = { ...issue("missing-meta", "warn"), pages: ["https://x.test"] };
  assert.deepEqual(aiFixesFor(found, s).map((f) => f.next), ["d"]);
  assert.deepEqual(aiFixesFor({ ...found, id: "mixed-content" }, s), []);
  assert.deepEqual(totalsOf([issue("a", "block", 4), issue("b", "warn", 2), issue("c", "block", 1)]), { errors: 5, warnings: 2, notices: 0 });
});
