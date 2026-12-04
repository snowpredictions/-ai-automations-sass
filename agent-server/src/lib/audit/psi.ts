/** Google PageSpeed Insights: the official Lighthouse PERFORMANCE score, run on Google's own
 *  machines (Chrome DevTools MCP's Lighthouse leaves performance out, and a shared server's CPU
 *  would not give a fair one). Needs a free API key; without one the report says so and shows no
 *  score. Only the home page is sent, and only when a key was configured to do exactly that. */

export type PsiRun = {
  score: number | null;
  fcpMs: number | null;
  lcpMs: number | null;
  tbtMs: number | null;
  cls: number | null;
  speedIndexMs: number | null;
};
export type Psi = {
  status: "ok" | "not-configured" | "error";
  message: string | null;
  url: string;
  mobile: PsiRun | null;
  desktop: PsiRun | null;
};

const TIMEOUT_MS = 90_000;

export function parsePsi(data: any): PsiRun | null {
  const lh = data?.lighthouseResult;
  if (!lh) return null;
  const n = (id: string) => (typeof lh.audits?.[id]?.numericValue === "number" ? lh.audits[id].numericValue : null);
  const round = (v: number | null) => (v == null ? null : Math.round(v));
  const score = lh.categories?.performance?.score;
  const cls = n("cumulative-layout-shift");
  return {
    score: typeof score === "number" ? Math.round(score * 100) : null,
    fcpMs: round(n("first-contentful-paint")),
    lcpMs: round(n("largest-contentful-paint")),
    tbtMs: round(n("total-blocking-time")),
    cls: cls == null ? null : Math.round(cls * 1000) / 1000,
    speedIndexMs: round(n("speed-index")),
  };
}

export async function fetchPageSpeed(url: string, key = process.env.PAGESPEED_API_KEY || process.env.CRUX_API_KEY, fetchImpl: typeof fetch = fetch): Promise<Psi> {
  const none = (status: Psi["status"], message: string): Psi => ({ status, message, url, mobile: null, desktop: null });
  if (!key) return none("not-configured", "The Google performance score is not switched on for this server yet.");
  const one = async (strategy: "mobile" | "desktop") => {
    const q = new URLSearchParams({ url, strategy, category: "performance", key });
    const res = await fetchImpl(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${q}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const data: any = await res.json().catch(() => null);
    // Google's reason is useful; the request address (which carries the key) never is.
    if (!res.ok) throw new Error(`Google PageSpeed answered ${res.status}${data?.error?.status ? ` (${data.error.status})` : ""}`);
    const run = parsePsi(data);
    if (!run) throw new Error("Google PageSpeed returned no result");
    return run;
  };
  const [m, d] = await Promise.allSettled([one("mobile"), one("desktop")]);
  const mobile = m.status === "fulfilled" ? m.value : null;
  const desktop = d.status === "fulfilled" ? d.value : null;
  if (!mobile && !desktop) {
    const why = m.status === "rejected" ? String(m.reason?.message ?? "") : "";
    return none("error", /answered/.test(why) ? `${why}.` : "Google PageSpeed could not be reached.");
  }
  return { status: "ok", message: null, url, mobile, desktop };
}
