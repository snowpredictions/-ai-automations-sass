"use client";
import { useEffect, useState } from "react";
import { shortUrl } from "@/lib/audit-view";
import { Box } from "./ui";

type Totals = { clicks: number; impressions: number; ctr: number; position: number | null };
type Visits = { sessions: number; users: number; keyEvents: number };
type Data = {
  ok: boolean; error?: string; configured?: boolean; connected?: boolean;
  gsc?: null | { error?: string; site?: string; now?: Totals; before?: Totals; queries?: { key: string; clicks: number; impressions: number; position: number }[]; index?: { url: string; verdict: string; detail: string }[] };
  ga4?: null | { error?: string; now?: Visits; before?: Visits; channels?: { name: string; sessions: number }[] };
};

function Change({ now, before, lowerIsBetter = false }: { now: number; before: number; lowerIsBetter?: boolean }) {
  if (!before) return <span className="sa-mut sa-sm">no earlier data</span>;
  const pct = Math.round(((now - before) / before) * 100);
  if (!pct) return <span className="sa-mut sa-sm">no change</span>;
  const good = lowerIsBetter ? pct < 0 : pct > 0;
  return <span className={`sa-sm ${good ? "sa-good" : "sa-bad"}`}>{lowerIsBetter ? (good ? "better by" : "worse by") : pct > 0 ? "up" : "down"} {Math.abs(pct)}%</span>;
}

const Stat = ({ label, value, children }: { label: string; value: string; children: React.ReactNode }) => (
  <div><div className="sa-mut sa-sm">{label}</div><div className="sa-num">{value}</div>{children}</div>
);
const GRID = { gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", borderBottom: "1px solid var(--lx-border)" };

export default function Search() {
  const [d, setD] = useState<Data | null>(null);
  useEffect(() => {
    fetch("/api/site-audit/search").then((r) => r.json()).then(setD).catch(() => setD({ ok: false, error: "Could not reach the server." }));
  }, []);
  if (!d) return <div className="sa-box sa-pad sa-mut" aria-busy="true">Asking Google for the last 28 days</div>;
  if (!d.ok) return <div className="sa-note err">{d.error}</div>;
  if (!d.configured) return <div className="sa-note">Google connection is not set up on this server yet.</div>;
  if (!d.connected)
    return <div className="sa-note info">Connect Google to see which searches bring people here, which pages Google has indexed and what visitors do. <a className="sa-link" href="/dashboard/connect">Connect Google</a></div>;
  const g = d.gsc, a = d.ga4;
  return (
    <>
      <Box title="Google Search" note={g?.site ? `${g.site} · last 28 days against the 28 before` : "Search Console"}>
        {!g ? <div className="sa-pad sa-mut">No Search Console property is selected. <a className="sa-link" href="/dashboard/connect">Choose one</a></div>
          : !g.now || !g.before ? <div className="sa-pad sa-mut">{g.error}</div>
          : (
            <>
              <div className="sa-summary" style={GRID}>
                <Stat label="Clicks" value={g.now.clicks.toLocaleString()}><Change now={g.now.clicks} before={g.before.clicks} /></Stat>
                <Stat label="Times shown" value={g.now.impressions.toLocaleString()}><Change now={g.now.impressions} before={g.before.impressions} /></Stat>
                <Stat label="Clicked when shown" value={`${(g.now.ctr * 100).toFixed(1)}%`}><Change now={g.now.ctr} before={g.before.ctr} /></Stat>
                <Stat label="Average position" value={g.now.position?.toFixed(1) ?? "—"}><Change now={g.now.position ?? 0} before={g.before.position ?? 0} lowerIsBetter /></Stat>
              </div>
              <div className="sa-scroll"><table>
                <thead><tr><th>Search</th><th className="r">Clicks</th><th className="r">Shown</th><th className="r">Position</th></tr></thead>
                <tbody>{g.queries?.length ? g.queries.map((q) => <tr key={q.key}><td>{q.key}</td><td className="r">{q.clicks.toLocaleString()}</td><td className="r">{q.impressions.toLocaleString()}</td><td className="r">{q.position.toFixed(1)}</td></tr>) : <tr><td className="sa-mut">Google reports no searches for this period.</td></tr>}</tbody>
              </table></div>
            </>
          )}
      </Box>
      {!!g?.index?.length && (
        <Box title="Is it in Google's index?" note="Asked page by page through URL Inspection, for your most seen pages">
          <div className="sa-scroll"><table><tbody>{g.index.map((p) => <tr key={p.url}><td className="sa-url">{shortUrl(p.url)}</td><td><span className={p.verdict === "PASS" ? "sa-good" : "sa-mid"}>{p.detail}</span></td></tr>)}</tbody></table></div>
        </Box>
      )}
      <Box title="Visitors" note="Google Analytics 4 · last 28 days against the 28 before">
        {!a ? <div className="sa-pad sa-mut">No Analytics property is selected. <a className="sa-link" href="/dashboard/connect">Choose one</a></div>
          : !a.now || !a.before ? <div className="sa-pad sa-mut">{a.error}</div>
          : (
            <>
              <div className="sa-summary" style={GRID}>
                <Stat label="Visits" value={a.now.sessions.toLocaleString()}><Change now={a.now.sessions} before={a.before.sessions} /></Stat>
                <Stat label="People" value={a.now.users.toLocaleString()}><Change now={a.now.users} before={a.before.users} /></Stat>
                <Stat label="Key events" value={a.now.keyEvents.toLocaleString()}><Change now={a.now.keyEvents} before={a.before.keyEvents} /></Stat>
              </div>
              <table><thead><tr><th>Where visits come from</th><th className="r">Visits</th></tr></thead><tbody>{(a.channels ?? []).map((c) => <tr key={c.name}><td>{c.name}</td><td className="r">{c.sessions.toLocaleString()}</td></tr>)}</tbody></table>
            </>
          )}
      </Box>
    </>
  );
}
