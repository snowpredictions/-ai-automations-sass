import { test } from "node:test";
import assert from "node:assert/strict";
import { diffRuns, formatMetric, jobFraction, PHASES, rate, splitIgnored, type Issue } from "./audit-view";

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
