/** Real visitors' loading experience from Google's Chrome UX Report API (free with a Google
 *  Cloud key, 150 requests a minute for the whole project). A quiet site has no record at all —
 *  that is an answer ("not enough visitors"), never a zero and never replaced by lab numbers. */
import type { AuditIssue } from "./checks.js";

export type FieldMetric = { p75: number; good: number | null; poor: number | null };
export type FieldData = {
  status: "ok" | "no-data" | "not-configured" | "error";
  message: string | null;
  period: string | null;
  lcp: FieldMetric | null;
  inp: FieldMetric | null;
  cls: FieldMetric | null;
  ttfb: FieldMetric | null;
};

const none = (status: FieldData["status"], message: string | null = null): FieldData => ({ status, message, period: null, lcp: null, inp: null, cls: null, ttfb: null });

function metric(m: any): FieldMetric | null {
  const p75 = Number(m?.percentiles?.p75);
  if (!Number.isFinite(p75)) return null;
  const share = (i: number) => (typeof m.histogram?.[i]?.density === "number" ? Math.round(m.histogram[i].density * 100) : null);
  return { p75, good: share(0), poor: share(2) };
}

export async function fetchFieldData(origin: string, key = process.env.CRUX_API_KEY, fetchImpl: typeof fetch = fetch): Promise<FieldData> {
  if (!key) return none("not-configured", "Real-visitor data is not switched on for this server yet.");
  try {
    const res = await fetchImpl(`https://chromeuxreport.googleapis.com/v1/records:queryRecord?key=${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ origin, formFactor: "PHONE" }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 404) return none("no-data", "Google has not collected enough visits from Chrome users to report on this site.");
    const data: any = await res.json();
    if (!res.ok) return none("error", `Google's real-visitor data could not be read (${res.status}).`);
    const m = data?.record?.metrics ?? {};
    const last = data?.record?.collectionPeriod?.lastDate;
    return {
      status: "ok",
      message: null,
      period: last ? `${last.year}-${String(last.month).padStart(2, "0")}-${String(last.day).padStart(2, "0")}` : null,
      lcp: metric(m.largest_contentful_paint),
      inp: metric(m.interaction_to_next_paint),
      cls: metric(m.cumulative_layout_shift),
      ttfb: metric(m.experimental_time_to_first_byte),
    };
  } catch {
    return none("error", "Google's real-visitor data could not be reached.");
  }
}

export function issuesFromField(origin: string, f: FieldData): AuditIssue[] {
  if (f.status !== "ok") return [];
  const out: AuditIssue[] = [];
  const add = (id: string, m: FieldMetric | null, limit: number, what: string, fix: string) => {
    if (m && m.p75 > limit) out.push({ id, severity: "warn", what, fix, pages: [origin + "/"], count: 1 });
  };
  add("field-lcp", f.lcp, 2500, "Real visitors on phones wait more than 2.5s for the main content", "Start with the slowest pages in the Speed tab: compress the main image and remove files that block the first paint.");
  add("field-inp", f.inp, 200, "Real visitors feel a delay after tapping or clicking", "Reduce JavaScript, especially third-party widgets and page-builder scripts.");
  add("field-cls", f.cls, 0.1, "Real visitors see content jump while the page loads", "Reserve space for images, ads and banners with fixed dimensions.");
  return out;
}
