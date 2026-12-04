import { test } from "node:test";
import assert from "node:assert/strict";
import { findPage, runProblem, shapeAudit, type AuditRow } from "./chat-audit";

const U = "https://www.shop.test";
const row: AuditRow = {
  score: 71, previous_score: 60, pages_checked: 2, created_at: "2026-12-01T00:00:00Z",
  issues: [
    { id: "slow-lcp", severity: "warn", category: "Core Web Vitals", what: "1 page is slow", fix: "Compress the image", pages: [U + "/pricing/"], count: 1 },
    { id: "not-found", severity: "block", category: "Crawlability", what: "1 link is broken", fix: "Fix the link", pages: [U + "/gone"], count: 1 },
  ],
  run: {
    scoreVersion: 2, websiteUrl: U, skipped: [], pages: [{ url: U + "/", status: 200 }, { url: U + "/pricing/", status: 200, hasIssue: true, words: 90 }],
    lab: [{ url: U + "/pricing/", ok: true, lcpMs: 4200, ttfbMs: 300, cls: null, insights: [], console: null, requests: null, lighthouse: null, error: null }],
    psi: { status: "not-configured", message: "Not switched on." },
  },
};
const ask = (topic?: string, query?: string) => shapeAudit({ row, job: null, history: [], topic, query, now: Date.parse("2026-12-04T00:00:00Z") }) as any;

test("errors come first, each with its fix", () => {
  const d = ask();
  assert.equal(d.problems_most_serious_first[0].type, "error");
  assert.equal(d.problems_most_serious_first[0].how_to_fix, "Fix the link");
  assert.equal(d.audit_age_days, 3);
});

test("speed says what was measured and says so when it was not", () => {
  const s = ask("speed").speed;
  assert.equal(s.pages[0].main_content_appears_LCP, "4.2 s (poor)");
  assert.equal(s.pages[0].layout_shift_CLS, "not measured");
  assert.match(s.google_performance_score_home_page, /^not measured: Not switched on/);
});

test("a page can be named loosely, and an unknown one is never guessed", () => {
  assert.equal(findPage(row.run.pages, "pricing"), U + "/pricing/");
  assert.equal(findPage(row.run.pages, "home page"), U + "/");
  assert.equal(findPage(row.run.pages, "careers"), null);
  assert.equal(ask("page", "pricing").page_report.problems_on_this_page.length, 1);
  assert.match(ask("page", "careers").page_report.result, /No checked page/);
});

test("a failed or stuck run is reported with a way forward", () => {
  const failed = runProblem({ status: "error", created_at: "2026-12-02T00:00:00Z", detail: { message: "Boom", hint: "Add the website" } }, row.created_at)!;
  assert.deepEqual([failed.what_happened, failed.how_to_fix], ["Boom", "Add the website"]);
  assert.equal(runProblem({ status: "error", created_at: "2026-11-01T00:00:00Z", detail: {} }, row.created_at), null, "an older failure is history");
  assert.match(runProblem({ status: "running", created_at: "2026-12-02T00:00:00Z", detail: {} }, row.created_at, Date.parse("2026-12-03T00:00:00Z"))!.what_happened, /stopped responding/);
});

test("with no Google score in the report, no number is offered in its place", () => {
  const d = ask();
  assert.match(d.speed_in_short.google_performance_score, /^not measured/);
});

test("words match addresses and check names whatever the punctuation", () => {
  assert.equal(findPage([{ url: U + "/catalogue/page-2.html" }, { url: U + "/catalogue/page-20.html" }], "catalogue page 2"), U + "/catalogue/page-2.html");
  assert.deepEqual(ask("problems", "not found").problems_most_serious_first.map((p: any) => p.problem), ["1 link is broken"]);
});

test("whatever part is asked for, the figures of the whole report travel with it", () => {
  for (const topic of ["overview", "speed", "writing", "history"]) {
    const b = ask(topic).report_in_brief;
    assert.equal(b.every_problem_found.length, 2, topic);
    assert.equal(b.pages_tested_in_browser[0].images_without_alt_text, "not measured");
    assert.equal(b.lighthouse_scores_out_of_100, "not measured");
  }
});
