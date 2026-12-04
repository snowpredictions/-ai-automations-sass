/** What Mr. Boss is handed when somebody asks about the site audit.
 *
 *  The model decides the question; this decides the facts. It picks the part of the stored report
 *  the question is about (speed, one page, wording, history …) and always carries the headline and
 *  anything that went wrong with the audit itself, with the fix. Every value is read from the
 *  report; what was not measured is said to be not measured, so there is nothing to fill in. */
import { average, formatBytes, pageState, rate, sameUrl, shortUrl, sortIssues, totalsOf, type Issue, type LabPage, type Metric, type Suggestions } from "./audit-view";

export const AUDIT_TOPICS = ["overview", "problems", "speed", "page", "writing", "ai_search", "history"] as const;
export type AuditTopic = (typeof AUDIT_TOPICS)[number];

export type AuditRow = { score: number; previous_score: number | null; pages_checked: number; issues: Issue[]; run: any; created_at: string };
export type AuditJobRow = { status: string; created_at: string; detail: any } | null;
export type AuditPast = { score: number; pages_checked: number; created_at: string; totals?: any; scoreVersion?: any };

const SEVERITY = { block: "error", warn: "warning", info: "notice" } as const;
const NOT = "not measured";
const STALL_MS = 12 * 60_000;
const cut = (s: unknown, n: number) => (typeof s === "string" ? (s.length > n ? s.slice(0, n) + "…" : s) : "");

const secs = (ms: number | null | undefined) => (ms == null ? NOT : `${(ms / 1000).toFixed(1)} s`);
const WORD = { good: "good", mid: "needs improvement", poor: "poor", none: NOT } as const;
const rated = (m: Metric, v: number | null | undefined) => (v == null ? NOT : `${m === "cls" ? v.toFixed(2) : secs(v)} (${WORD[rate(m, v)]})`);

const problem = (i: Issue, pages = 3) => ({
  type: SEVERITY[i.severity] ?? "notice",
  area: i.category ?? "Other",
  problem: cut(i.what, 240),
  how_to_fix: cut(i.fix, 400),
  pages_affected: i.count,
  example_pages: (i.pages ?? []).slice(0, pages),
});

/** Whether the last run itself went wrong, in words with a next step. */
export function runProblem(job: AuditJobRow, reportAt: string | null, now = Date.now()) {
  if (!job) return null;
  const newer = !reportAt || Date.parse(job.created_at) >= Date.parse(reportAt) - 60_000;
  const d = job.detail ?? {};
  if ((job.status === "error" || job.status === "skipped") && newer) {
    return { what_happened: cut(d.message, 300) || "The last audit failed.", cause: cut(d.cause, 300) || null, how_to_fix: cut(d.hint, 300) || "Run the audit again from the Audit page or ask me to run it." };
  }
  if (job.status === "running") {
    const last = Date.parse(d.progress?.at ?? job.created_at);
    return now - last > STALL_MS
      ? { what_happened: "The last audit stopped responding.", cause: null, how_to_fix: "Run the audit again." }
      : { what_happened: `An audit is running right now${d.progress?.label ? `: ${cut(d.progress.label, 120)}` : ""}.`, cause: null, how_to_fix: "Wait for it to finish; the figures below are from the report on file." };
  }
  return null;
}

function labRow(p: LabPage) {
  if (!p.ok) return { page: p.url, result: `not measured: ${cut(p.error, 160)}` };
  return {
    page: p.url,
    main_content_appears_LCP: rated("lcp", p.lcpMs),
    server_answers_TTFB: rated("ttfb", p.ttfbMs),
    layout_shift_CLS: rated("cls", p.cls),
    page_weight: p.weight ? `${formatBytes(p.weight.bytes)} in ${p.weight.requests} requests` : NOT,
    console_errors: p.console ? p.console.errors : NOT,
    files_that_failed: p.requests ? p.requests.failed.slice(0, 3) : NOT,
    chrome_blames: (p.insights ?? []).slice(0, 5).map((i) => i.title ?? i.name),
  };
}

function speed(row: AuditRow) {
  const run = row.run ?? {};
  const lab: LabPage[] = Array.isArray(run.lab) ? run.lab : [];
  const ok = lab.filter((p) => p.ok);
  const lh = ok.filter((p) => p.lighthouse);
  const score = (k: "accessibility" | "bestPractices" | "seo") => average(lh.map((p) => p.lighthouse!.scores[k])) ?? NOT;
  const psi = run.psi;
  const field = run.field;
  return {
    google_performance_score_home_page: psi?.status === "ok" ? { phone: psi.mobile?.score ?? NOT, desktop: psi.desktop?.score ?? NOT } : `${NOT}: ${psi?.message ?? "this report has none"}`,
    real_visitors: field?.status === "ok"
      ? { main_content_appears_LCP: rated("lcp", field.lcp?.p75), response_to_tap_INP: field.inp ? `${field.inp.p75} ms (${WORD[rate("inp", field.inp.p75)]})` : NOT, layout_shift_CLS: rated("cls", field.cls?.p75) }
      : `${NOT}: ${field?.message ?? "this report has none"}`,
    test_phone_average: ok.length ? { pages_tested: ok.length, main_content_appears_LCP: rated("lcp", average(ok.map((p) => p.lcpMs))), server_answers_TTFB: rated("ttfb", average(ok.map((p) => p.ttfbMs))) } : `${NOT}: ${run.labPending ? "browser tests are still running" : "no page was tested in the browser"}`,
    good_limits: "LCP up to 2.5 s, TTFB up to 0.8 s, CLS up to 0.1. The test phone is a simulated slow phone, not real visitors.",
    lighthouse_scores_out_of_100: lh.length ? { accessibility: score("accessibility"), best_practices: score("bestPractices"), seo: score("seo") } : NOT,
    pages: lab.slice(0, 10).map(labRow),
    speed_problems: sortIssues((row.issues ?? []).filter((i) => i.category === "Performance" || i.category === "Core Web Vitals")).slice(0, 8).map((i) => problem(i)),
  };
}

/** Always present, so a speed or "performance score" question can never be answered from some
 *  other number that happens to carry the word. */
function speedShort(run: any) {
  const ok: LabPage[] = (Array.isArray(run.lab) ? run.lab : []).filter((p: LabPage) => p.ok);
  const psi = run.psi;
  return {
    google_performance_score: psi?.status === "ok" ? { phone: psi.mobile?.score ?? NOT, desktop: psi.desktop?.score ?? NOT } : `${NOT} — there is no Google performance score in this report. ${psi?.message ?? ""}`.trim(),
    test_phone_main_content_LCP: rated("lcp", average(ok.map((p) => p.lcpMs))),
    test_phone_server_answer_TTFB: rated("ttfb", average(ok.map((p) => p.ttfbMs))),
    pages_tested: ok.length,
  };
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The whole report in brief, sent with EVERY question. Which part the model asked for only adds
 *  detail: a figure that is in the report is never missing from an answer because the model chose
 *  a different part (measured 2026-12-04: "accessibility score kya hai" was answered "the report
 *  has none" because only the speed part carried it). */
function factSheet(row: AuditRow, issues: Issue[]) {
  const run = row.run ?? {};
  const pages: any[] = Array.isArray(run.pages) ? run.pages : [];
  const lab: LabPage[] = Array.isArray(run.lab) ? run.lab : [];
  const ok = lab.filter((p) => p.ok);
  const lh = ok.filter((p) => p.lighthouse);
  const score = (k: "accessibility" | "bestPractices" | "seo" | "agentic") => average(lh.map((p) => p.lighthouse!.scores[k])) ?? NOT;
  const states: Record<string, number> = {};
  for (const p of pages) states[pageState(p)] = (states[pageState(p)] ?? 0) + 1;
  const seen = ok.filter((p) => p.rendered);
  const links = run.links;
  return {
    lighthouse_scores_out_of_100: lh.length ? { accessibility: score("accessibility"), best_practices: score("bestPractices"), seo: score("seo"), ai_agent_readiness: score("agentic") } : NOT,
    ai_search_health_out_of_100: run.aiHealth?.score ?? NOT,
    page_states: states,
    pages_that_do_not_open: pages.filter((p) => pageState(p) === "Broken").slice(0, 15).map((p) => `${p.url} (${p.status ?? "no answer"})`),
    links_and_images_checked: links ? { checked: links.checked, broken: (links.broken ?? []).length, broken_ones: (links.broken ?? []).slice(0, 10).map((b: any) => `${b.url} (${b.status}, linked from ${b.from?.[0] ?? "?"})`) } : NOT,
    every_problem_found: issues.slice(0, 45).map((i) => `${SEVERITY[i.severity]} | ${i.category ?? "Other"} | ${cut(i.what, 150)} | pages: ${i.count}`),
    checks_not_listed_above_found_nothing: "An automated check with no line in every_problem_found passed on the pages checked.",
    // Totals are added up here: left to add per-page figures itself, a model states one page's count as every page's.
    images_without_alt_text_in_total: seen.length ? `${seen.reduce((n, p) => n + p.rendered!.imagesNoAlt, 0)} of ${seen.reduce((n, p) => n + p.rendered!.images, 0)} images, added up over ${seen.length} tested pages (pages have different numbers of images)` : NOT,
    pages_tested_in_browser: ok.slice(0, 10).map((p) => ({
      page: p.url,
      LCP: rated("lcp", p.lcpMs),
      TTFB: rated("ttfb", p.ttfbMs),
      CLS: rated("cls", p.cls),
      weight: p.weight ? formatBytes(p.weight.bytes) : NOT,
      accessibility: p.lighthouse?.scores.accessibility ?? NOT,
      images_without_alt_text: p.rendered ? `${p.rendered.imagesNoAlt} of ${p.rendered.images}` : NOT,
      words_sent_by_server_vs_after_javascript: p.rendered ? `${pages.find((x) => sameUrl(x.url, p.url))?.words ?? "?"} vs ${p.rendered.words}` : NOT,
      main_heading: p.rendered ? p.rendered.h1[0] ?? "none" : NOT,
      console_error_text: p.console ? p.console.samples.slice(0, 2).map((s) => cut(s, 160)) : NOT,
    })),
    javascript_check: seen.length ? "Compare the two word counts per tested page; close numbers mean the content does not depend on JavaScript." : NOT,
  };
}

const wantsHome = (q: string) => /^(\/|home|home\s*page|homepage|main\s*page)$/i.test(q);

/** The stored page the words point at: an address, a path, or "home". */
export function findPage(pages: { url: string }[], query: string): string | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  if (wantsHome(q)) return pages.find((p) => shortUrl(p.url) === "/")?.url ?? null;
  const exact = pages.find((p) => sameUrl(p.url.toLowerCase(), q) || sameUrl(shortUrl(p.url).toLowerCase(), q.startsWith("/") ? q : "/" + q));
  if (exact) return exact.url;
  // "catalogue page 2" means /catalogue/page-2.html: compare words, not punctuation.
  const wanted = plain(q);
  if (!wanted) return null;
  return pages.filter((p) => shortUrl(p.url) !== "/" && ` ${plain(shortUrl(p.url))} `.includes(` ${wanted} `)).sort((a, b) => a.url.length - b.url.length)[0]?.url ?? null;
}

function onePage(row: AuditRow, query: string) {
  const run = row.run ?? {};
  const pages: any[] = Array.isArray(run.pages) ? run.pages : [];
  const url = findPage(pages, query);
  if (!url) return { asked_for: query, result: "No checked page matches this. Do not write text or report findings for it: list the checked pages and ask which one is meant.", some_checked_pages: pages.slice(0, 12).map((p) => p.url) };
  const p = pages.find((x) => x.url === url);
  const lab: LabPage | undefined = (run.lab ?? []).find((x: LabPage) => sameUrl(x.url, url));
  const s = (run.suggestions as Suggestions | null)?.pages?.find((x) => sameUrl(x.url, url));
  return {
    page: url,
    state: pageState(p),
    status_code: p.status ?? "did not answer",
    words: p.words ?? NOT,
    internal_links_to_it: p.inLinks ?? NOT,
    browser_test: lab ? labRow(lab) : "this page was not one of those tested in the browser",
    problems_on_this_page: sortIssues((row.issues ?? []).filter((i) => (i.pages ?? []).some((u) => sameUrl(u, url)))).map((i) => problem(i, 0)),
    ai_suggested_text: s ? { current: s.now, suggested: s.next, add_to_page: s.add } : "no AI suggestion for this page",
  };
}

function writing(row: AuditRow) {
  const s: Suggestions | null = row.run?.suggestions ?? null;
  if (!s || s.status !== "ok") return { result: s?.message ?? "This report has no AI suggestions. A new audit writes them." };
  return {
    note: "These are AI suggestions, not measurements. Nothing on the site was changed.",
    pages: s.pages.slice(0, 6).map((p) => ({ page: p.url, current: p.now, suggested: p.next, add_to_page: p.add })),
    article_ideas: s.articles,
    searches_from_search_console: s.searches.slice(0, 10),
  };
}

export function shapeAudit(input: { row: AuditRow; job: AuditJobRow; history: AuditPast[]; ignored?: string[]; topic?: string; query?: string; now?: number }): Record<string, unknown> {
  const { row, job, history, now = Date.now() } = input;
  const run = row.run ?? {};
  const topic = (AUDIT_TOPICS as readonly string[]).includes(input.topic ?? "") ? (input.topic as AuditTopic) : "overview";
  const query = (input.query ?? "").trim();
  const ignored = new Set(input.ignored ?? []);
  const issues = sortIssues((Array.isArray(row.issues) ? row.issues : []).filter((i) => !ignored.has(i.id)));
  const totals = totalsOf(Array.isArray(row.issues) ? row.issues : []);
  const comparable = Number(run.scoreVersion) >= 2;

  const gaps = [...(Array.isArray(run.skipped) ? run.skipped : [])];
  if (!comparable) gaps.push("This report is from an older version of the audit. Run a new audit for the current score, AI suggestions and browser details.");

  const base: Record<string, unknown> = {
    website: run.websiteUrl ?? null,
    audit_ran_at: row.created_at,
    audit_age_days: Math.max(0, Math.floor((now - Date.parse(row.created_at)) / 86_400_000)),
    site_health_out_of_100: row.score,
    previous_site_health: comparable && row.previous_score != null ? row.previous_score : "no comparable earlier score",
    pages_checked: row.pages_checked,
    problem_counts: Object.fromEntries((["block", "warn", "info"] as const).map((s) => [
      `${SEVERITY[s]}s`,
      `${totals[s === "block" ? "errors" : s === "warn" ? "warnings" : "notices"]} (the figure on the Audit page: pages affected, added up), from ${issues.filter((i) => i.severity === s).length} different kinds of problem`,
    ])),
    speed_in_short: speedShort(run),
    report_in_brief: factSheet(row, issues),
    audit_run_problem: runProblem(job, row.created_at, now) ?? "none",
    not_covered_by_this_report: gaps.slice(0, 6),
  };

  const words = plain(query);
  const matching = words
    ? issues.filter((i) => plain(`${i.id} ${i.what} ${i.category} ${i.fix} ${(i.pages ?? []).join(" ")}`).includes(words))
    : issues;

  let detail: Record<string, unknown>;
  if (topic === "speed") detail = { speed: speed(row) };
  else if (topic === "page") detail = { page_report: onePage(row, query) };
  else if (topic === "writing") detail = { writing: writing(row) };
  else if (topic === "ai_search") detail = { ai_search_health: run.aiHealth ?? NOT, ai_crawlers: run.aiSearch ?? "no robots.txt could be read", problems: issues.filter((i) => i.category === "AI Search").map((i) => problem(i)) };
  else if (topic === "history") detail = { earlier_audits: history.map((h) => ({ ran_at: h.created_at, site_health: h.score, scored_the_same_way: Number(h.scoreVersion) === Number(run.scoreVersion), pages: h.pages_checked, totals: h.totals ?? NOT })) };
  else {
    const limit = topic === "problems" ? 20 : 8;
    const shown = matching.length ? matching : issues;
    detail = {
      ...(words && !matching.length ? { search_note: `No problem mentions "${query}". These are all the problems instead.` } : {}),
      problem_kinds_total: shown.length,
      problems_most_serious_first: shown.slice(0, limit).map((i) => problem(i, words && matching.length && matching.length <= 5 ? 25 : 3)),
      ...(shown.length > limit ? { more_not_listed_here: shown.length - limit } : {}),
      share_of_checklist_passed_by_area_NOT_a_google_score: Array.isArray(run.thematic) ? Object.fromEntries(run.thematic.map((t: any) => [`${t.category} checklist`, `${t.health}% passed`])) : NOT,
    };
  }

  return {
    ...base,
    ...detail,
    read_before_answering:
      "Answer the question asked, from these values only. If audit_run_problem is not 'none', say what happened and how to fix it. " +
      "When you name a problem, give its fix and how many pages it touches. Anything marked 'not measured' was not measured: say so, never estimate it, and never substitute a different number for it. " +
      "AI-suggested text must be presented as a suggestion.",
  };
}
