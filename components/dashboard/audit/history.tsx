"use client";
import { useEffect, useState } from "react";
import { diffRuns, sortIssues, totalsOf, type HistoryRow, type Report, type Severity } from "@/lib/audit-view";
import { Box, Spark } from "./ui";
import { plural } from "./issues";

type OldRun = { id: string; score: number; pagesChecked: number; version: number; issues: { id: string; severity: Severity; what: string; count: number }[] };

export function Compare({ r, history }: { r: Report; history: HistoryRow[] }) {
  const older = history.filter((h) => h.id !== r.id);
  const [pick, setPick] = useState(older[older.length - 1]?.id ?? "");
  const [run, setRun] = useState<OldRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!pick) return;
    let live = true;
    setRun(null);
    setError(null);
    fetch(`/api/site-audit?run=${encodeURIComponent(pick)}`).then((x) => x.json()).then((d) => live && (d.ok ? setRun(d.run) : setError(d.error))).catch(() => live && setError("Could not load that run."));
    return () => { live = false; };
  }, [pick]);
  if (!older.length) return <Box title="Compare crawls"><div className="sa-pad sa-mut">There is one audit so far. After the next one you can compare them here.</div></Box>;

  const diff = run ? diffRuns(r.issues as OldRun["issues"], run.issues) : null;
  const then = run ? totalsOf(run.issues) : null;
  // [name, before, now, true when a higher number is better]
  const rows: [string, number, number, boolean][] = run && then ? [
    ...(run.version === r.scoreVersion ? [["Site Health", run.score, r.score, true] as [string, number, number, boolean]] : []),
    ["Errors", then.errors, r.totals.errors, false],
    ["Warnings", then.warnings, r.totals.warnings, false],
    ["Notices", then.notices, r.totals.notices, false],
    ["Crawled pages", run.pagesChecked, r.pagesChecked, true],
  ] : [];
  return (
    <>
      <select className="sa-input sa-noprint" style={{ alignSelf: "flex-start" }} aria-label="Compare with" value={pick} onChange={(e) => setPick(e.target.value)}>
        {[...older].reverse().map((o) => <option key={o.id} value={o.id}>Compared with {new Date(o.createdAt).toLocaleString()}</option>)}
      </select>
      {!diff ? <div className="sa-box sa-pad sa-mut">{error ?? "Loading"}</div> : (
        <>
          <Box title="Then and now" note={run!.version === r.scoreVersion ? undefined : "Site Health is left out: the older audit was scored differently."}>
            <div className="sa-scroll"><table>
              <thead><tr><th>Measure</th><th className="r">Then</th><th className="r">Now</th><th className="r">Change</th></tr></thead>
              <tbody>{rows.map(([name, a, b, up]) => <tr key={name}><td>{name}</td><td className="r">{a}</td><td className="r">{b}</td><td className={`r ${a === b ? "sa-none" : b > a === up ? "sa-good" : "sa-bad"}`}>{b === a ? "0" : `${b > a ? "+" : ""}${b - a}`}</td></tr>)}</tbody>
            </table></div>
          </Box>
          <Box title="What changed">
            <table><tbody>
              {sortIssues(diff.fixed).map((i) => <tr key={"f" + i.id}><td><span className="sa-good">Fixed</span></td><td>{i.what}</td></tr>)}
              {sortIssues(diff.fresh).map((i) => <tr key={"n" + i.id}><td><span className="sa-bad">New</span></td><td>{i.what}</td></tr>)}
              {!diff.fixed.length && !diff.fresh.length && <tr><td className="sa-mut">The same {plural(diff.still.length, "kind")} of issue as then.</td></tr>}
            </tbody></table>
          </Box>
        </>
      )}
    </>
  );
}

export function ProgressTab({ r, history }: { r: Report; history: HistoryRow[] }) {
  const scored = history.filter((h) => h.version === r.scoreVersion);
  const counted = history.filter((h) => h.totals);
  const charts: [string, number[], string][] = [
    ["Site Health", scored.map((h) => h.score), "sa-acc"],
    ["AI Search Health", history.filter((h) => h.aiScore != null).map((h) => h.aiScore!), "sa-acc"],
    ["Errors", counted.map((h) => h.totals!.errors), "sa-bad"],
    ["Warnings", counted.map((h) => h.totals!.warnings), "sa-mid"],
    ["Crawled pages", history.map((h) => h.pagesChecked), "sa-good"],
  ];
  return (
    <>
      <div className="sa-g3">
        {charts.map(([name, values, cls]) => (
          <section key={name} className="sa-box sa-pad">
            <h2>{name}</h2>
            <div className="sa-num">{values.at(-1)?.toLocaleString() ?? "—"}</div>
            <Spark values={values} cls={cls} label={name} />
          </section>
        ))}
      </div>
      <Box title="All audits">
        <div className="sa-scroll"><table>
          <thead><tr><th>When</th><th>Started by</th><th className="r">Pages</th><th className="r">Errors</th><th className="r">Warnings</th><th className="r">Health</th></tr></thead>
          <tbody>{[...history].reverse().map((x) => <tr key={x.id}><td>{new Date(x.createdAt).toLocaleString()}</td><td className="sa-mut">{x.trigger === "schedule" ? "Schedule" : x.trigger === "manual" ? "You" : "—"}</td><td className="r">{x.pagesChecked}</td><td className="r">{x.totals?.errors ?? "—"}</td><td className="r">{x.totals?.warnings ?? "—"}</td><td className="r"><b>{x.score}</b>{x.version !== r.scoreVersion && <span className="sa-mut sa-sm"> old scoring</span>}</td></tr>)}</tbody>
        </table></div>
      </Box>
    </>
  );
}
