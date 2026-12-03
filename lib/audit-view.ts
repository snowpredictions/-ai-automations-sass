/** The Audit page's types and the pure decisions behind it — kept out of the components so each
 *  one can be tested. The shapes mirror what agent-server writes into `site_audits`. */

export type Severity = "block" | "warn" | "info";
export type Issue = { id: string; severity: Severity; what: string; fix: string; pages: string[]; count: number; category?: string };
export type CrawledPage = {
  url: string; status: number | null; redirectedTo: string | null; ms: number | null; error: string | null;
  hasIssue?: boolean; blocked?: boolean; depth?: number | null; titleChars?: number | null; words?: number | null; inLinks?: number | null;
};
export type LighthouseScores = { accessibility: number | null; bestPractices: number | null; seo: number | null; agentic: number | null };
export type LabPage = {
  url: string; ok: boolean; error: string | null; lcpMs: number | null; ttfbMs: number | null; cls: number | null;
  insights: { name: string; title?: string; description: string }[];
  console: { errors: number; samples: string[] } | null;
  requests: { total: number; failed: { url: string; status: string }[] } | null;
  lighthouse: { scores: LighthouseScores; failed: { id: string; category: string; title: string; description: string; nodes: string[] }[] } | null;
  hasShot?: boolean;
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
};
export type HistoryRow = { id: string; score: number; blocks: number; warns: number; pagesChecked: number; trigger: "manual" | "schedule" | null; createdAt: string };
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
