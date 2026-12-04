"use client";
import { pageState, PAGE_STATES, scoreWord, splitIgnored, type HistoryRow, type Report } from "@/lib/audit-view";
import { Box, Gauge, Ring, Spark, tone } from "./ui";
import { AiPanel } from "./ai";
import { IssueList, plural, type Ignoring, type Open } from "./issues";

const STATE_TONE = { Healthy: "sa-good", Broken: "sa-bad", "Has issues": "sa-mid", Redirects: "sa-acc", Blocked: "sa-none" } as const;

export default function Overview({ r, history, open, ignoring, openArea, printing }: { r: Report; history: HistoryRow[]; open: Open; ignoring: Ignoring; openArea: (a: string) => void; printing: boolean }) {
  const { open: issues } = splitIgnored(r.issues, ignoring.ignored);
  const top = issues.filter((i) => i.severity !== "info").slice(0, 6);
  const comparable = r.scoreVersion >= 2;
  const diff = !comparable || r.previousScore == null ? null : r.score - r.previousScore;
  const withTotals = history.filter((h) => h.totals);
  const previous = withTotals.filter((h) => h.id !== r.id).at(-1)?.totals ?? null;
  const counts = PAGE_STATES.map((s) => ({ s, n: r.pages.filter((p) => pageState(p) === s).length }));
  const trend = (key: "errors" | "warnings" | "notices") => withTotals.map((h) => h.totals![key]);
  const delta = (key: "errors" | "warnings" | "notices") => {
    if (!previous) return null;
    const d = r.totals[key] - previous[key];
    return d === 0 ? <span className="sa-mut sa-sm"> no change</span> : <span className={`sa-sm ${d < 0 ? "sa-good" : "sa-bad"}`}> {d > 0 ? "+" : ""}{d}</span>;
  };
  // No real-visitor data means Core Web Vitals was not checked in the field; no browser run, none at all.
  const themes = r.thematic.filter((t) => t.category !== "Core Web Vitals" || r.lab.some((p) => p.ok) || r.field?.status === "ok");

  // A ring near 100% beside "no issues" and beside "3 notes" are different things; say which.
  const themeNote = (category: string) => {
    const mine = issues.filter((i) => (i.category ?? "Other") === category);
    const real = mine.filter((i) => i.severity !== "info");
    const touched = Math.max(0, ...real.map((i) => i.count));
    if (!mine.length) return <span className="sa-mut">Nothing found</span>;
    return (
      <>
        <button className="sa-link" onClick={() => openArea(category)}>{real.length ? plural(real.length, "problem") : plural(mine.length, "note")}</button>
        <span className="sa-mut sa-sm">{real.length ? `up to ${plural(touched, "page")}` : "nothing to fix"}</span>
      </>
    );
  };

  return (
    <>
      <div className="sa-wide">
      <div className="sa-box sa-strip">
        <div>
          <h2>Site Health</h2>
          <Gauge value={r.score} label="Site health" />
          <div style={{ textAlign: "center" }}><b className={tone(r.score)}>{scoreWord(r.score)}</b>{diff != null && diff !== 0 && <span className={`sa-sm ${diff > 0 ? "sa-good" : "sa-bad"}`}> {diff > 0 ? "+" : ""}{diff} since last audit</span>}</div>
          <div className="sa-mut sa-sm" style={{ textAlign: "center" }}>{comparable ? "How healthy your checked pages are on average." : "Scored the old way. Run a new audit."}</div>
        </div>
        <div>
          <h2>Crawled Pages</h2>
          <div className="sa-num">{r.pagesChecked.toLocaleString()}</div>
          <div className="sa-stack" aria-hidden="true">{counts.filter((c) => c.n).map((c) => <i key={c.s} className={STATE_TONE[c.s]} style={{ width: `${(c.n / Math.max(1, r.pages.length)) * 100}%` }} />)}</div>
          {counts.map((c) => <div key={c.s} className="sa-kv"><span><span className={`sa-sq ${STATE_TONE[c.s]}`} />{c.s}</span><button className="sa-link" onClick={() => open.tab("pages")}>{c.n.toLocaleString()}</button></div>)}
        </div>
        <div>
          <h2>AI Search Health</h2>
          {r.aiHealth ? (
            <>
              <Gauge value={r.aiHealth.score} label="AI search health" />
              {r.aiHealth.parts.map((p) => <div key={p.id} className="sa-kv sa-sm" title={p.detail}><span className="sa-mut">{p.label}</span><b className={tone(p.pct)}>{p.pct}%</b></div>)}
            </>
          ) : <p className="sa-mut">Not measured in this report. Run a new audit.</p>}
        </div>
        <div>
          <h2>Blocked from AI Search</h2>
          {r.aiSearch ? (
            <>
              <div className="sa-mut sa-sm" style={{ marginBottom: 6 }}>What your robots.txt says about your home page</div>
              {r.aiSearch.map((b) => <div key={b.bot} className="sa-kv"><span title={b.label}>{b.bot}</span><b className={b.allowed ? "sa-good" : "sa-bad"}>{b.allowed ? "Allowed" : "Blocked"}</b></div>)}
            </>
          ) : <p className="sa-mut">No robots.txt could be read, so there are no rules to report.</p>}
        </div>
      </div>

      </div>

      {diff != null && diff <= -5 && <div className="sa-note err" role="alert">Site health fell {Math.abs(diff)} points since the last audit. <button className="sa-link" onClick={() => open.tab("compare")}>See what changed</button></div>}

      <div className="sa-counts">
          {([["errors", "Errors", "sa-bad"], ["warnings", "Warnings", "sa-mid"], ["notices", "Notices", "sa-acc"]] as const).map(([key, label, cls]) => (
            <section key={key} className="sa-box sa-pad">
              <h2>{label}</h2>
              <div><span className={`sa-num ${cls}`}>{r.totals[key].toLocaleString()}</span>{delta(key)}</div>
              <Spark values={trend(key)} cls={cls} label={label} />
            </section>
          ))}
      </div>

        <Box title="Top issues and how to fix them" note="Most serious first. The number is how many pages each one touches." action={<button className="sa-link sa-noprint" onClick={() => open.tab("issues")}>View all issues ({issues.length})</button>}>
          {top.length ? <IssueList r={r} issues={top} open={open} ignoring={ignoring} printing={printing} /> : <div className="sa-pad">No errors or warnings are open.</div>}
        </Box>

      {!printing && <AiPanel r={r} ignored={ignoring.ignored} open={open} />}

      {themes.length > 0 && (
        <>
          <h2>Thematic Reports</h2>
          <div className="sa-them">
            {themes.map((t) => (
              <section key={t.category} className="sa-box sa-pad">
                <h2>{t.category}</h2>
                <Ring value={t.health} label={t.category} />
                {themeNote(t.category)}
              </section>
            ))}
          </div>
        </>
      )}

      {r.skipped.length > 0 && <Box title="Not covered by this audit"><div className="sa-pad sa-mut">{r.skipped.map((s) => <div key={s}>{s}</div>)}</div></Box>}
    </>
  );
}
