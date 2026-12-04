import type { Job } from "pg-boss";
import { Agent, type AgentContext, type AgentJobData } from "./base.js";
import { auditFacts, extractFacts, summarizeAudit, topIssues, SCORE_VERSION, type AuditIssue, type AuditPage, type AuditResult } from "../lib/audit/checks.js";
import { auditTarget, chooseUrls, fetchAllPages, fetchSiteContext, DEFAULT_PAGE_LIMIT } from "../lib/audit/fetchSite.js";
import { checkLinks, type LinkRun } from "../lib/audit/links.js";
import { runBrowserAudit, issuesFromLab, type BrowserRun, type PageLab } from "../lib/audit/devtools.js";
import { fetchFieldData, issuesFromField, type FieldData } from "../lib/audit/crux.js";
import { aiSearchAccess } from "../lib/audit/robots.js";
import { adoptOrigin, rehost, resolveOrigin } from "../lib/audit/siteHost.js";
import { aiSearchHealth, type AiHealth } from "../lib/audit/aiHealth.js";
import { fetchPageSpeed, type Psi } from "../lib/audit/psi.js";
import { pickPages, suggestImprovements, type Suggestions } from "../lib/audit/suggest.js";
import { loadInsights } from "../lib/insights.js";
import { loadActiveProfile, profileBlock } from "../lib/siteProfile.js";
import { supabase } from "../supabase.js";

/** How many pages get a real browser. The rules above cover every page; a browser visit costs
 *  about half a minute, so it goes to the home page and the next pages in line. */
const BROWSER_PAGE_LIMIT = 10;
/** Absolute ceiling on the browser phase (devtools.ts's own 10-minute budget + slack). */
const BROWSER_PHASE_CEILING_MS = 13 * 60_000;

/** Mr. Audit — "is anything on my site broken or quietly costing me traffic?" (§7.4).
 *
 *  THE SHAPE OF A RUN (the phase names are what the Audit page's progress bar reads, and they
 *  only ever move forward):
 *    target  → map     work out what to audit (sitemap, else the pages already crawled);
 *    fetch             read every page over HTTP, one at a time;
 *    links             ask whether the links and images on those pages lead anywhere,
 *                      and FILE THE REPORT — everything after this only adds to it, so a
 *                      browser that dies cannot take the crawl with it;
 *    browser           Chrome DevTools MCP on a sample of pages (lib/audit/devtools.ts);
 *    finish            real-visitor data from CrUX, then update the same row.
 *
 *  It will not invent a number, will not change anything on the customer's site, and a broken
 *  site is the audit's answer rather than a crashed job. */
export class AuditAgent extends Agent {
  type = "audit";

  async run(job: Job<AgentJobData>, ctx: AgentContext) {
    const { tenantId } = job.data;
    const d = job.data as Record<string, any>;
    const limit = Math.max(1, Math.min(200, Number(d.pages) || DEFAULT_PAGE_LIMIT));
    const startedAt = new Date().toISOString();
    const t0 = Date.now();

    ctx.onProgress({ phase: "target", label: "Finding your site…" });
    ctx.progress(0.03, "Finding your site");

    const { data: tenant } = await supabase.from("tenants").select("website_url").eq("id", tenantId).single();
    const target = auditTarget(tenant?.website_url);
    if (!target.ok) {
      // Returned, not thrown: nothing here is retryable and the fix is a sentence from the
      // user. Same contract the leads agent uses for a missing ICP.
      ctx.log(target.reason, "warn");
      return { audited: false, question: target.reason, score: null, issues: [] };
    }

    ctx.onProgress({ phase: "map", label: "Reading robots.txt and your sitemap…" });
    ctx.progress(0.08, "Reading robots.txt and your sitemap");

    // The address on file may only be a doorway ("site.com" that sends everyone to "www.site.com").
    // The audit works where the site really is.
    const origin = await resolveOrigin(target.origin);
    if (origin !== target.origin) ctx.log(`${target.origin} sends visitors to ${origin}, so that is what I am auditing.`);

    const site = await fetchSiteContext(origin);
    ctx.log(site.sitemapUrls ? `Sitemap lists ${site.sitemapUrls.length} pages.` : "No sitemap found — auditing the pages we already know about.");

    const { data: crawledRows } = await supabase.from("site_pages").select("url").eq("tenant_id", tenantId).limit(limit * 2);
    const moved = (u: string) => rehost(u, origin) ?? u;
    const urls = chooseUrls(origin, site.sitemapUrls?.map(moved) ?? null, (crawledRows ?? []).map((r: any) => moved(String(r.url))), limit);

    ctx.onProgress({ phase: "fetch", label: `Checking ${urls.length} pages…`, done: 0, total: urls.length, at: new Date().toISOString() });

    const pages = await fetchAllPages(urls, (done, total, url) => {
      ctx.data("page", { url, done, total });
      ctx.progress(0.1 + 0.45 * (done / Math.max(1, total)), `Checked ${done} of ${total} pages`);
      ctx.onProgress({ phase: "fetch", label: `Checked ${done} of ${total} pages`, done, total, at: new Date().toISOString() });
    });

    // One DOM at a time, and each page's HTML is released as soon as its facts are taken
    // (checks.ts's PageFacts says why: 156 DOMs at once was an out-of-memory kill).
    const facts = extractFacts(pages, true);
    // Before anything reads the links or the sitemap: other spellings of this site are this site.
    const hostIssues = adoptOrigin(site, facts, origin);

    ctx.onProgress({ phase: "links", label: "Checking links and images…", at: new Date().toISOString() });
    ctx.progress(0.55, "Checking links and images");
    const links = await checkLinks(facts, site, (done, total) => {
      ctx.onProgress({ phase: "links", label: `Checked ${done} of ${total} links and images`, done, total, at: new Date().toISOString() });
    }).catch((e: any): LinkRun => ({ checked: 0, found: 0, broken: [], issues: [], skipped: [`Links could not be checked: ${e?.message ?? "unknown error"}.`] }));

    const trigger: "manual" | "schedule" = d.source === "schedule" ? "schedule" : "manual";
    const previous = await previousScore(tenantId);
    const aiSearch = aiSearchAccess(site.robotsTxt);
    const meta: Meta = { startedAt, t0, limit, trigger, websiteUrl: origin, pages, links, aiSearch, aiHealth: aiSearchHealth(facts, aiSearch), psi: null, suggestions: null };

    const evaluate = (extra: AuditIssue[], skipped: string[]) => {
      const result = auditFacts(facts, site, { issues: [...hostIssues, ...links.issues, ...extra], skippedReason: null });
      result.skipped.push(...links.skipped, ...skipped);
      return result;
    };

    /* ── STAGE 1: file the report before any browser starts ─────────────────────────────── */
    const stage1 = evaluate([], ["Browser tests are running now — this report updates itself when they finish."]);
    for (const issue of stage1.issues) ctx.data("issue", issue);
    ctx.data("score", { score: stage1.score, blocks: stage1.blocks, warns: stage1.warns, pages: stage1.pagesChecked });

    const { data: saved, error: saveError } = await supabase
      .from("site_audits")
      .insert(auditRow(tenantId, stage1, previous, null, null, meta))
      .select("id")
      .single();
    if (saveError) {
      console.error("[audit] could not save the report:", saveError.message);
      ctx.log(`The audit ran but the report could not be saved: ${saveError.message}`, "error");
    } else {
      ctx.log(`Report filed (score ${stage1.score}/100, ${stage1.pagesChecked} pages) — now testing in a real browser.`);
    }

    // Both wait on somebody else's server, so they run beside the browser rather than after it.
    // Neither can fail the audit: each answers with a sentence when it has nothing.
    const suggesting = writeSuggestions(tenantId, pickPages(facts, stage1.issues, origin));
    const scoring = fetchPageSpeed(origin + "/");

    /* ── STAGE 2: real browser on a sample, real visitors from CrUX ─────────────────────── */
    const readable = facts.filter((f) => f.readable).map((f) => f.page.url);
    const sample = [...new Set([origin + "/", ...readable])].slice(0, BROWSER_PAGE_LIMIT);
    ctx.onProgress({ phase: "browser", label: `Testing ${sample.length} pages in a real browser…`, done: 0, total: sample.length, at: new Date().toISOString() });
    ctx.progress(0.65, "Testing in a real browser");

    const stopped = (skippedReason: string): BrowserRun => ({ ran: false, skippedReason, pages: [] });
    let guard: NodeJS.Timeout | undefined;
    const browser = await Promise.race([
      runBrowserAudit(sample, (done, total, url) => {
        ctx.data("page", { url, done, total, phase: "browser" });
        ctx.progress(0.65 + 0.3 * (done / total), `Tested ${done} of ${total} pages in the browser`);
        ctx.onProgress({ phase: "browser", label: `Tested ${done} of ${total} pages in the browser`, done, total, at: new Date().toISOString() });
      }).catch((e: any) => stopped(`The browser tests failed: ${e?.message ?? "unknown error"}.`)),
      new Promise<BrowserRun>((resolve) => {
        guard = setTimeout(() => resolve(stopped("The browser stopped answering and the audit went on without it.")), BROWSER_PHASE_CEILING_MS);
      }),
    ]);
    clearTimeout(guard);
    if (browser.skippedReason) ctx.log(browser.skippedReason, "warn");

    ctx.onProgress({ phase: "finish", label: "Adding Google data and AI suggestions…", at: new Date().toISOString() });
    ctx.progress(0.97, "Finishing the report");
    const [field, psi, suggestions] = await Promise.all([fetchFieldData(origin), scoring, suggesting]);
    meta.psi = psi;
    meta.suggestions = suggestions;

    const unmeasured = browser.pages.filter((p) => !p.ok).length;
    const result = evaluate(
      [...issuesFromLab(browser.pages.filter((p) => p.ok)), ...issuesFromField(origin, field)],
      browser.skippedReason ? [browser.skippedReason] : unmeasured ? [`${unmeasured} of ${browser.pages.length} sampled pages could not be tested in the browser.`] : [],
    );
    for (const issue of result.issues) if (!stage1.issues.some((i) => i.id === issue.id)) ctx.data("issue", issue);
    ctx.data("score", { score: result.score, blocks: result.blocks, warns: result.warns, pages: result.pagesChecked });
    const summary = summarizeAudit(result, previous);

    if (saved?.id) {
      const { error: updateError } = await supabase.from("site_audits").update(auditRow(tenantId, result, previous, browser, field, meta)).eq("id", saved.id);
      if (updateError) {
        console.error("[audit] report filed but the browser update failed:", updateError.message);
        ctx.log(`The report is filed, but the browser results could not be added: ${updateError.message}`, "error");
      } else {
        await saveScreenshots(tenantId, saved.id, browser.pages);
      }
    }

    ctx.progress(1, "Audit finished");

    return {
      audited: true,
      auditId: saved?.id ?? null,
      score: result.score,
      previousScore: previous,
      pagesChecked: result.pagesChecked,
      blocks: result.blocks,
      warns: result.warns,
      // §7.4's "top-5 issues plain language me" — the whole list is in the report.
      issues: topIssues(result).map(short),
      allIssues: result.issues.length,
      skipped: result.skipped,
      summary,
    };
  }
}

/** The AI suggestions, with whatever this business has told us and Google has measured. */
async function writeSuggestions(tenantId: string, pages: ReturnType<typeof pickPages>): Promise<Suggestions> {
  const [profile, insights] = await Promise.all([
    loadActiveProfile(tenantId).catch(() => null),
    loadInsights(tenantId).catch(() => null),
  ]);
  const searches = new Map<string, number>();
  for (const q of [...(insights?.strikingDistance ?? []), ...(insights?.winning ?? [])]) searches.set(q.query, q.impressions);
  return suggestImprovements(pages, {
    business: profileBlock(profile?.profile ?? null).slice(0, 3000),
    searches: [...searches].slice(0, 20).map(([query, impressions]) => ({ query, impressions })),
  });
}

type Meta = {
  startedAt: string; t0: number; limit: number; trigger: "manual" | "schedule"; websiteUrl: string; pages: AuditPage[]; links: LinkRun;
  aiSearch: ReturnType<typeof aiSearchAccess>; aiHealth: AiHealth | null; psi: Psi | null; suggestions: Suggestions | null;
};

/** Pages affected, added up per severity — what the Errors / Warnings / Notices figures show. */
export function issueTotals(issues: AuditIssue[]) {
  const sum = (s: AuditIssue["severity"]) => issues.filter((i) => i.severity === s).reduce((n, i) => n + i.count, 0);
  return { errors: sum("block"), warnings: sum("warn"), notices: sum("info") };
}

/** Screenshots live apart from the report row, so reading a report never drags images with it.
 *  Missing migration 045 costs the pictures, nothing else. */
async function saveScreenshots(tenantId: string, auditId: string, pages: PageLab[]) {
  const rows = pages.filter((p) => p.screenshot).map((p) => ({ audit_id: auditId, tenant_id: tenantId, url: p.url, jpeg_base64: p.screenshot }));
  if (!rows.length) return;
  const { error } = await supabase.from("site_audit_shots").insert(rows);
  if (error) {
    console.warn("[audit] screenshots not saved (is migration 045 applied?):", error.message);
    return;
  }
  // Pictures are only worth keeping for recent reports.
  const { data: recent } = await supabase.from("site_audits").select("id").eq("tenant_id", tenantId).order("created_at", { ascending: false }).limit(3);
  const keep = (recent ?? []).map((r: any) => r.id);
  if (keep.length) await supabase.from("site_audit_shots").delete().eq("tenant_id", tenantId).not("audit_id", "in", `(${keep.join(",")})`);
}

/** The site_audits row, built the same way for stage 1 (browser null = still running) and
 *  stage 2, so the two can never drift in shape. */
function auditRow(
  tenantId: string,
  result: AuditResult,
  previous: number | null,
  browser: BrowserRun | null,
  field: FieldData | null,
  meta: Meta,
) {
  // A light per-page summary — status, redirect, response time, and (2026-09-05) which of the
  // report's OWN two exact sets a page falls in (`result.pagesWithIssues`/`blockedPages` —
  // never approximated, see checks.ts's own comment on those fields) plus checks.ts's
  // per-page `pageStats` for the Statistics tab — never the full `html`/`bytes` (that stays
  // transient; checks.ts's network-free reasoning applies here too). null on a page with no
  // HTML (a 404, a PDF, a timeout): not measured, not zero.
  const issuePages = new Set(result.pagesWithIssues);
  const blockedPages = new Set(result.blockedPages);
  const stats = new Map(result.pageStats.map((s) => [s.url, s]));
  const pageSummary = meta.pages.map((p) => {
    const st = stats.get(p.url) ?? null;
    return {
      url: p.url,
      status: p.status,
      redirectedTo: p.finalUrl && p.finalUrl !== p.url ? p.finalUrl : null,
      ms: p.ms,
      error: p.error ?? null,
      hasIssue: issuePages.has(p.url),
      blocked: blockedPages.has(p.url),
      depth: st ? st.depth : null,
      titleChars: st ? st.titleChars : null,
      descriptionChars: st ? st.descriptionChars : null,
      words: st ? st.words : null,
      inLinks: st ? st.inLinks : null,
      outLinks: st ? st.outLinks : null,
    };
  });

  return {
    tenant_id: tenantId,
    score: result.score,
    previous_score: previous,
    pages_checked: result.pagesChecked,
    blocks: result.blocks,
    warns: result.warns,
    issues: result.issues,
    run: {
      started_at: meta.startedAt,
      finished_at: new Date().toISOString(),
      seconds: Math.round((Date.now() - meta.t0) / 1000),
      limit: meta.limit,
      skipped: result.skipped,
      // Who asked for this run — the scheduler's weekly sweep or a person. Anything
      // unrecognised defaults to "manual" rather than claiming a schedule that did not happen.
      trigger: meta.trigger,
      // The real domain, for the report page's own big heading.
      websiteUrl: meta.websiteUrl,
      pages: pageSummary,
      engine: 2,
      scoreVersion: SCORE_VERSION,
      totals: issueTotals(result.issues),
      aiHealth: meta.aiHealth,
      // null until the finishing step, like `lab` while the browser is still running.
      psi: meta.psi,
      suggestions: meta.suggestions,
      // Browser results per sampled page, minus the screenshots (those have their own table).
      lab: (browser?.pages ?? []).map(({ screenshot, ...p }) => ({ ...p, hasShot: !!screenshot })),
      // True between stage 1 and stage 2. A row still saying so long after `started_at` is a run
      // whose browser phase never came back, and the report page says exactly that.
      labPending: browser === null,
      field,
      links: { checked: meta.links.checked, found: meta.links.found, broken: meta.links.broken.slice(0, 200) },
      // Real, named-bot robots.txt evaluation — null only when robots.txt could not be read.
      aiSearch: meta.aiSearch,
      // Every check this run COULD have made, with its category — the exact denominator the
      // report page's thematic rings divide by (MASTER_PLAN §27). Stored per run.
      catalogue: result.catalogue,
      // Per-category health, same arithmetic as the score itself.
      thematic: result.thematic,
    },
    summary: summarizeAudit(result, previous),
  };
}

/** The chat card's row: what is wrong, what to do, how many pages. Not the full issue — the
 *  page list belongs on the report page, and a chat card with 40 URLs in it is a wall. */
function short(i: AuditIssue) {
  return { id: i.id, severity: i.severity, what: i.what, fix: i.fix, pages: i.count };
}

async function previousScore(tenantId: string): Promise<number | null> {
  const { data } = await supabase
    .from("site_audits")
    .select("score")
    .eq("tenant_id", tenantId)
    // A score from an older arithmetic is not comparable: no previous score rather than a false drop.
    .eq("run->>scoreVersion", String(SCORE_VERSION))
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const n = Number(data?.score);
  return Number.isFinite(n) ? n : null;
}
