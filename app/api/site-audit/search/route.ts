import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTenantId } from "@/lib/supabase/tenant";
import { SCOPE_GA4, SCOPE_GSC, accessTokenFor, ga4Report, googleConfigured, inspectUrl, loadGoogle, searchAnalytics, type GscRow } from "@/lib/google";

/** The Audit page's "Search & traffic" tab: what Google itself reports about the site, read live
 *  with the tenant's own connection. Last 28 days against the 28 before. Each source fails on
 *  its own, with Google's reason, so one missing permission never blanks the other. */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DAYS = 28;
const LAG = 3; // Search Console finalises about two days late
const INSPECT_PAGES = 5;
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

function totals(rows: GscRow[]) {
  const clicks = rows.reduce((n, r) => n + r.clicks, 0);
  const impressions = rows.reduce((n, r) => n + r.impressions, 0);
  // Position is an average weighted by how often each day was shown.
  return { clicks, impressions, ctr: impressions ? clicks / impressions : 0, position: impressions ? rows.reduce((n, r) => n + r.position * r.impressions, 0) / impressions : null };
}

export async function GET() {
  const supabase = await createClient();
  const tenantId = await getCurrentTenantId(supabase);
  if (!tenantId) return NextResponse.json({ ok: false, error: "Not signed in." }, { status: 401 });
  if (!googleConfigured()) return NextResponse.json({ ok: true, configured: false, connected: false });
  const creds = await loadGoogle(supabase, tenantId);
  if (!creds) return NextResponse.json({ ok: true, configured: true, connected: false });

  let token: string;
  try {
    token = await accessTokenFor(creds);
  } catch {
    return NextResponse.json({ ok: false, error: "Google no longer accepts this connection. Reconnect Google on the Connect page." });
  }
  const has = (s: string) => (creds.scopes ?? []).includes(s);

  const gsc = async () => {
    const site = creds.gscSiteUrl;
    if (!site || !has(SCOPE_GSC)) return null;
    try {
      const end = day(LAG), start = day(LAG + DAYS - 1);
      const [now, before, queries, pages] = await Promise.all([
        searchAnalytics(token, site, "date", start, end, 40),
        searchAnalytics(token, site, "date", day(LAG + 2 * DAYS - 1), day(LAG + DAYS), 40),
        searchAnalytics(token, site, "query", start, end, 15),
        searchAnalytics(token, site, "page", start, end, INSPECT_PAGES),
      ]);
      const index = await Promise.all(
        pages.map(async (p) => {
          try {
            const r = await inspectUrl(token, site, p.key);
            return { url: p.key, verdict: r.verdict, detail: r.coverageState };
          } catch (e: any) {
            return { url: p.key, verdict: "ERROR", detail: `Could not be inspected: ${e?.message ?? "unknown error"}` };
          }
        })
      );
      return { site, now: totals(now), before: totals(before), queries: queries.sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions), index };
    } catch (e: any) {
      return { error: `Search Console: ${e?.message ?? "request failed"}` };
    }
  };

  const ga4 = async () => {
    const property = creds.ga4PropertyId;
    if (!property || !has(SCOPE_GA4)) return null;
    try {
      const metrics = [{ name: "sessions" }, { name: "totalUsers" }, { name: "keyEvents" }];
      const period = (from: number, to: number) => ga4Report(token, property, { dateRanges: [{ startDate: day(from), endDate: day(to) }], metrics });
      const [now, before, channels] = await Promise.all([
        period(DAYS, 1),
        period(2 * DAYS, DAYS + 1),
        ga4Report(token, property, { dateRanges: [{ startDate: day(DAYS), endDate: day(1) }], dimensions: [{ name: "sessionDefaultChannelGroup" }], metrics: [{ name: "sessions" }], orderBys: [{ metric: { metricName: "sessions" }, desc: true }], limit: 8 }),
      ]);
      const read = (r: Awaited<ReturnType<typeof ga4Report>>) => {
        const [sessions = 0, users = 0, keyEvents = 0] = r.rows[0]?.metrics ?? [];
        return { sessions, users, keyEvents };
      };
      return { now: read(now), before: read(before), channels: channels.rows.map((r) => ({ name: r.dims[0], sessions: r.metrics[0] })) };
    } catch (e: any) {
      return { error: `Google Analytics: ${e?.message ?? "request failed"}` };
    }
  };

  const [g, a] = await Promise.all([gsc(), ga4()]);
  return NextResponse.json({ ok: true, configured: true, connected: true, gsc: g, ga4: a });
}
