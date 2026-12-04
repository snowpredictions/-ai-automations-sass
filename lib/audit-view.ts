/** The Audit page's types and the pure decisions behind it — kept out of the components so each
 *  one can be tested. The shapes mirror what agent-server writes into `site_audits`. */

export type Severity = "block" | "warn" | "info";
export type Issue = { id: string; severity: Severity; what: string; fix: string; pages: string[]; count: number; category?: string };
export type CrawledPage = {
  url: string; status: number | null; redirectedTo: string | null; ms: number | null; error: string | null;
  hasIssue?: boolean; blocked?: boolean; depth?: number | null; titleChars?: number | null; descriptionChars?: number | null; words?: number | null; inLinks?: number | null; outLinks?: number | null;
};
export type LighthouseScores = { accessibility: number | null; bestPractices: number | null; seo: number | null; agentic: number | null };
export type LabPage = {
  url: string; ok: boolean; error: string | null; lcpMs: number | null; ttfbMs: number | null; cls: number | null;
  insights: { name: string; title?: string; description: string }[];
  console: { errors: number; samples: string[] } | null;
  requests: { total: number; failed: { url: string; status: string }[] } | null;
  lighthouse: { scores: LighthouseScores; failed: { id: string; category: string; title: string; description: string; nodes: string[] }[] } | null;
  hasShot?: boolean;
  rendered?: { title: string; h1: string[]; h2: number; words: number; links: number; images: number; imagesNoAlt: number } | null;
  weight?: { requests: number; bytes: number; sized: number; byType: { type: string; requests: number; bytes: number }[]; largest: { url: string; type: string; bytes: number }[] } | null;
  desktop?: { lcpMs: number | null; cls: number | null } | null;
};
export type Totals = { errors: number; warnings: number; notices: number };
export type AiHealth = { score: number; parts: { id: string; label: string; pct: number; detail: string }[] };
export type PsiRun = { score: number | null; fcpMs: number | null; lcpMs: number | null; tbtMs: number | null; cls: number | null; speedIndexMs: number | null };
export type Psi = { status: "ok" | "not-configured" | "error"; message: string | null; url: string; mobile: PsiRun | null; desktop: PsiRun | null };
export type TextField = "title" | "description" | "h1";
export type PageSuggestion = { url: string; now: Record<TextField, string>; next: Record<TextField, string | null>; why: string; add: string[] };
export type Suggestions = {
  status: "ok" | "error"; message: string | null; pages: PageSuggestion[];
  articles: { title: string; why: string }[]; searches: { query: string; impressions: number }[];
};
export type FieldMetric = { p75: number; good: number | null; poor: number | null };
export type FieldData = { status: "ok" | "no-data" | "not-configured" | "error"; message: string | null; period: string | null; lcp: FieldMetric | null; inp: FieldMetric | null; cls: FieldMetric | null; ttfb: FieldMetric | null };
export type BrokenTarget = { url: string; kind: "internal" | "external" | "image"; status: string; from: string[] };
export type Report = {
  id: string; engine: number; score: number; previousScore: number | null; pagesChecked: number; blocks: number; warns: number;
  issues: Issue[]; skipped: string[]; lab: LabPage[]; labPending: boolean; field: FieldData | null;
  links: { checked: number; found: number; broken: BrokenTarget[] } | null;
  pages: CrawledPage[]; websiteUrl: string | null; aiSearch: { bot: string; label: string; allowed: boolean }[] | null;
  thematic: { category: string; health: number; issues: number; checks: number }[];
  startedAt: string | null; trigger: "manual" | "schedule" | null; seconds: number | null; createdAt: string;
  /** 2 = the current Site Health arithmetic; scores of different versions are never compared. */
  scoreVersion: number; totals: Totals; aiHealth: AiHealth | null; psi: Psi | null; suggestions: Suggestions | null;
};
export type HistoryRow = {
  id: string; score: number; blocks: number; warns: number; pagesChecked: number; trigger: "manual" | "schedule" | null; createdAt: string;
  version: number; totals: Totals | null; aiScore: number | null;
};
export type Payload = { ok: boolean; schemaReady: boolean; latest: Report | null; history: HistoryRow[]; ignored: string[]; canIgnore: boolean };
export type AuditJob = {
  id: string; status: string; action: string; createdAt: string; stalled: boolean;
  progress: { phase: string | null; label: string | null; done: number | null; total: number | null; at: string | null };
  error: { message: string; cause: string | null; hint: string | null } | null;
};

const RANK: Record<Severity, number> = { block: 0, warn: 1, info: 2 };

/** The order somebody would work in: errors, then warnings, then notes; widest first. */
export function sortIssues<T extends { severity: Severity; count: number }>(issues: T[]): T[] {
  return [...issues].sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.count - a.count);
}

export function splitIgnored(issues: Issue[], ignored: string[]): { open: Issue[]; hidden: Issue[] } {
  const set = new Set(ignored);
  const all = sortIssues(issues);
  return { open: all.filter((i) => !set.has(i.id)), hidden: all.filter((i) => set.has(i.id)) };
}

export function diffRuns<T extends { id: string }>(latest: T[], older: T[]): { fresh: T[]; fixed: T[]; still: T[] } {
  const before = new Set(older.map((i) => i.id));
  const now = new Set(latest.map((i) => i.id));
  return { fresh: latest.filter((i) => !before.has(i.id)), fixed: older.filter((i) => !now.has(i.id)), still: latest.filter((i) => before.has(i.id)) };
}

export type Rating = "good" | "mid" | "poor" | "none";
/** web.dev's own thresholds: [good up to, poor above]. */
const LIMITS = { lcp: [2500, 4000], inp: [200, 500], cls: [0.1, 0.25], ttfb: [800, 1800] } as const;
export type Metric = keyof typeof LIMITS;
export function rate(metric: Metric, value: number | null | undefined): Rating {
  if (value == null) return "none";
  const [good, poor] = LIMITS[metric];
  return value <= good ? "good" : value <= poor ? "mid" : "poor";
}
export function formatMetric(metric: Metric, value: number | null | undefined): string {
  if (value == null) return "—";
  if (metric === "cls") return value.toFixed(2);
  return metric === "lcp" || value >= 1000 ? `${(value / 1000).toFixed(1)} s` : `${Math.round(value)} ms`;
}

export function scoreWord(score: number): string {
  return score >= 90 ? "Excellent" : score >= 70 ? "Good" : score >= 50 ? "Needs work" : "Poor";
}

export function average(values: (number | null | undefined)[]): number | null {
  const real = values.filter((v): v is number => typeof v === "number");
  return real.length ? Math.round(real.reduce((a, b) => a + b, 0) / real.length) : null;
}

/** The run's phases and the share of the bar each owns — in the order agents/audit.ts sends them. */
export const PHASES = [
  { id: "target", label: "Finding your site", from: 0, to: 0.05 },
  { id: "map", label: "Reading your sitemap", from: 0.05, to: 0.1 },
  { id: "fetch", label: "Reading pages", from: 0.1, to: 0.55 },
  { id: "links", label: "Checking links", from: 0.55, to: 0.65 },
  { id: "browser", label: "Testing in a browser", from: 0.65, to: 0.95 },
  { id: "finish", label: "Finishing", from: 0.95, to: 1 },
] as const;

export function jobFraction(p: AuditJob["progress"] | null): number {
  const phase = PHASES.find((x) => x.id === p?.phase);
  if (!p || !phase) return 0.01;
  const inner = p.total && p.done != null ? Math.min(1, p.done / p.total) : 0;
  return phase.from + (phase.to - phase.from) * inner;
}

const WHY: Record<string, string> = {
  Crawlability: "If search engines cannot open or read a page, it cannot appear in results at all.",
  HTTPS: "Browsers warn visitors away from anything that is not secure.",
  "Technical SEO": "Faults in how pages are built can stop them displaying or being read correctly.",
  "On-Page SEO": "This decides what people see in search results and whether they click.",
  Content: "Search engines rank pages that answer something. Thin or repeated text answers little.",
  "Internal Linking": "Links are how visitors and search engines find your pages and judge which matter.",
  "International SEO": "Language settings decide which country and audience see the page.",
  "AI Search": "Assistants such as ChatGPT quote pages they can read and understand.",
  Performance: "Slow pages lose visitors before anything is seen.",
  "Core Web Vitals": "Google measures these on real visits and counts them in ranking.",
};
export function whyItMatters(category: string | undefined): string {
  return WHY[category ?? ""] ?? "It affects how visitors and search engines experience your site.";
}

export function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search || "/";
  } catch {
    return url;
  }
}

export const sameUrl = (a: string, b: string) => a.replace(/\/$/, "") === b.replace(/\/$/, "");

/** Pages affected, added up per severity. */
export function totalsOf(issues: { severity: Severity; count: number }[]): Totals {
  const sum = (s: Severity) => issues.filter((i) => i.severity === s).reduce((n, i) => n + i.count, 0);
  return { errors: sum("block"), warnings: sum("warn"), notices: sum("info") };
}

export type PageState = "Healthy" | "Broken" | "Has issues" | "Redirects" | "Blocked";
export const PAGE_STATES: PageState[] = ["Healthy", "Broken", "Has issues", "Redirects", "Blocked"];
export function pageState(p: CrawledPage): PageState {
  return p.status == null || p.status >= 400 ? "Broken" : p.blocked ? "Blocked" : p.redirectedTo ? "Redirects" : p.hasIssue ? "Has issues" : "Healthy";
}

export type Bucket = { label: string; n: number; tone: "good" | "mid" | "bad" | "none" };
export type Chart = { title: string; rows: Bucket[] };

/** The Statistics tab, counted from the crawl's own per-page rows. A page without a measurement
 *  is left out of that chart rather than counted as zero. */
export function statistics(pages: CrawledPage[]): Chart[] {
  type Rule = [string, Bucket["tone"], (v: number) => boolean];
  const chart = (title: string, pick: (p: CrawledPage) => number | null | undefined, rules: Rule[]): Chart => {
    const values = pages.map(pick).filter((v): v is number => typeof v === "number");
    return { title, rows: values.length ? rules.map(([label, tone, is]) => ({ label, tone, n: values.filter(is).length })) : [] };
  };
  return [
    chart("HTTP status", (p) => p.status ?? 0, [["2xx works", "good", (v) => v >= 200 && v < 300], ["3xx redirect", "mid", (v) => v >= 300 && v < 400], ["4xx not found", "bad", (v) => v >= 400 && v < 500], ["5xx or no answer", "bad", (v) => v >= 500 || v === 0]]),
    chart("Clicks from home page", (p) => p.depth, [["Home", "good", (v) => v === 0], ["1 click", "good", (v) => v === 1], ["2-3 clicks", "good", (v) => v === 2 || v === 3], ["4 or more", "mid", (v) => v > 3]]),
    chart("Title length", (p) => p.titleChars, [["Missing", "bad", (v) => v === 0], ["Short (under 30)", "mid", (v) => v > 0 && v < 30], ["Good (30-60)", "good", (v) => v >= 30 && v <= 60], ["Long (over 60)", "mid", (v) => v > 60]]),
    chart("Description length", (p) => p.descriptionChars, [["Missing", "bad", (v) => v === 0], ["Short (under 70)", "mid", (v) => v > 0 && v < 70], ["Good (70-160)", "good", (v) => v >= 70 && v <= 160], ["Long (over 160)", "mid", (v) => v > 160]]),
    chart("Words per page", (p) => p.words, [["Under 150", "bad", (v) => v < 150], ["150-299", "mid", (v) => v >= 150 && v < 300], ["300-999", "good", (v) => v >= 300 && v < 1000], ["1000 or more", "good", (v) => v >= 1000]]),
    chart("Server response", (p) => (p.status == null ? null : p.ms), [["Under 0.8 s", "good", (v) => v < 800], ["0.8-1.5 s", "mid", (v) => v >= 800 && v <= 1500], ["Over 1.5 s", "bad", (v) => v > 1500]]),
    chart("Internal links to a page", (p) => p.inLinks, [["None", "bad", (v) => v === 0], ["1", "mid", (v) => v === 1], ["2-5", "good", (v) => v >= 2 && v <= 5], ["6 or more", "good", (v) => v > 5]]),
  ];
}

/** What Chrome blamed, most widespread first. */
export function causes(lab: LabPage[]): { name: string; title: string; description: string; pages: string[] }[] {
  const by = new Map<string, { name: string; title: string; description: string; pages: string[] }>();
  for (const p of lab) for (const i of p.insights) {
    const row = by.get(i.name) ?? { name: i.name, title: i.title ?? i.name, description: i.description, pages: [] };
    row.pages.push(p.url);
    by.set(i.name, row);
  }
  return Array.from(by.values()).sort((a, b) => b.pages.length - a.pages.length);
}

const ISSUE_FIELD: Record<string, TextField> = {
  "missing-title": "title", "long-title": "title", "short-title": "title", "duplicate-title": "title", "h1-equals-title": "title",
  "missing-meta": "description", "duplicate-meta": "description",
  "missing-h1": "h1", "multiple-h1": "h1",
};
export const FIELD_NAME: Record<TextField, string> = { title: "Google title", description: "Google description", h1: "Main heading" };

/** The AI texts that answer one finding: only for pages the finding is on, only for the text it is about. */
export function aiFixesFor(issue: Issue, s: Suggestions | null): { url: string; field: TextField; now: string; next: string }[] {
  const field = ISSUE_FIELD[issue.id];
  if (!field || s?.status !== "ok") return [];
  return s.pages
    .filter((p) => p.next[field] && issue.pages.some((u) => sameUrl(u, p.url)))
    .map((p) => ({ url: p.url, field, now: p.now[field], next: p.next[field]! }));
}

export function formatBytes(n: number | null | undefined): string {
  if (n == null) return "—";
  return n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`;
}
