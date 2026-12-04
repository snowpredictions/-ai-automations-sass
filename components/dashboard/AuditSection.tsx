"use client";
import { useCallback, useEffect, useState } from "react";
import { useStore } from "@/lib/store";
import { splitIgnored, type AuditJob, type Issue, type Payload } from "@/lib/audit-view";
import { CSS, Progress } from "./audit/ui";
import { PageDrawer, Pages, Speed, Statistics } from "./audit/views";
import { Issues, type Ignoring, type Open, type TabId } from "./audit/issues";
import Overview from "./audit/overview";
import { AiTab } from "./audit/ai";
import { Compare, ProgressTab } from "./audit/history";
import Search from "./audit/search";

/** /dashboard/audit. This file only loads data, follows a running audit and decides which view
 *  is showing; what each view looks like is in ./audit/. The two rules the page has always
 *  kept: never show a number nobody measured, never change the customer's site. */

const CACHE = "sa-audit-v3";
const POLL_MS = 3000;
const GIVE_UP_MS = 25 * 60_000;
const TABS: [TabId, string][] = [["overview", "Overview"], ["issues", "Issues"], ["pages", "Crawled Pages"], ["speed", "Speed"], ["stats", "Statistics"], ["ai", "AI Suggestions"], ["search", "Search & traffic"], ["compare", "Compare Crawls"], ["progress", "Progress"]];

export default function AuditSection() {
  const { toast } = useStore();
  const [data, setData] = useState<Payload | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [job, setJob] = useState<AuditJob | null>(null);
  const [running, setRunning] = useState<{ sinceJob: string | null; startedAt: number } | null>(null);
  const [starting, setStarting] = useState(false);
  const [tab, setTab] = useState<TabId>("overview");
  const [area, setArea] = useState("all");
  const [page, setPage] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await fetch("/api/site-audit").then((r) => r.json());
      if (!d.ok) return setFailed(d.error || "Could not load your audit.");
      setData(d);
      setFailed(null);
      try { sessionStorage.setItem(CACHE, JSON.stringify(d)); } catch { /* full or private: fine */ }
    } catch {
      setFailed("Could not load your audit. Check your connection and refresh.");
    }
  }, []);

  const status = useCallback(async (): Promise<AuditJob | null> => {
    try {
      const d = await fetch("/api/site-audit/status").then((r) => r.json());
      if (d.ok) { setJob(d.job ?? null); return d.job ?? null; }
    } catch { /* the next poll tries again */ }
    return null;
  }, []);

  useEffect(() => {
    try {
      const cached = sessionStorage.getItem(CACHE);
      if (cached) setData((d) => d ?? JSON.parse(cached));
    } catch { /* ignore */ }
    load();
    // A run the schedule or another tab started is followed the same way as one started here.
    status().then((j) => {
      if (j?.status === "running" && !j.stalled) setRunning({ sinceJob: null, startedAt: Date.parse(j.createdAt) || Date.now() });
    });
  }, [load, status]);

  useEffect(() => {
    if (!running) return;
    let seenReportFor: string | null = null;
    const timer = setInterval(async () => {
      const j = await status();
      const mine = j && j.id !== running.sinceJob;
      // The page and link results are on file once the browser phase starts: show them then.
      if (mine && j.progress.phase === "browser" && seenReportFor !== j.id) { seenReportFor = j.id; await load(); }
      if (mine && ((j.status !== "running" && j.status !== "queued") || j.stalled)) {
        setRunning(null);
        await load();
        if (j.status === "success") toast("Audit finished.");
        else toast("The audit did not finish. The reason is on the page.", "error");
      } else if (Date.now() - running.startedAt > GIVE_UP_MS) {
        setRunning(null);
        toast("This is taking much longer than it should. Refresh later.", "error");
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [running, status, load, toast]);

  const start = async () => {
    setStarting(true);
    try {
      const d = await fetch("/api/agents/trigger", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "audit", source: "manual" }) }).then((r) => r.json());
      if (d.ok) setRunning({ sinceJob: job?.id ?? null, startedAt: Date.now() });
      else toast(d.error || "Could not start the audit.", "error");
    } catch {
      toast("Could not start the audit. Network error.", "error");
    } finally {
      setStarting(false);
    }
  };

  const toggleIgnore = async (i: Issue) => {
    const ignored = !data!.ignored.includes(i.id);
    const res = await fetch("/api/site-audit/ignore", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ checkId: i.id, ignored }) }).then((r) => r.json()).catch(() => null);
    if (!res?.ok) return toast(res?.error || "Could not save that.", "error");
    setData((d) => d && { ...d, ignored: ignored ? [...d.ignored, i.id] : d.ignored.filter((x) => x !== i.id) });
  };

  const print = () => {
    setPrinting(true);
    window.addEventListener("afterprint", () => setPrinting(false), { once: true });
    setTimeout(() => window.print(), 250);
  };

  const closePage = useCallback(() => setPage(null), []);
  const open: Open = { page: setPage, tab: (t) => { setArea("all"); setTab(t); } };
  const ignoring: Ignoring = { ignored: data?.ignored ?? [], canIgnore: !!data?.canIgnore, toggle: toggleIgnore };
  const openArea = (a: string) => { setArea(a); setTab("issues"); };

  const r = data?.latest ?? null;
  const show = (t: TabId) => (printing ? t !== "search" && t !== "compare" && t !== "progress" : tab === t);
  const jobProblem = !running && job && (job.status === "error" || job.status === "skipped" || job.stalled) && (!r || Date.parse(job.createdAt) > Date.parse(r.createdAt)) ? job : null;
  // A report still waiting for its browser phase with nothing running is a phase that died.
  const abandoned = r?.labPending && !running;
  const domain = r?.websiteUrl?.replace(/^https?:\/\//, "").replace(/\/$/, "");

  return (
    <div className="sa">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="sa-head">
        <div>
          <h1>Site audit{domain ? ` · ${domain}` : ""}</h1>
          <div className="sa-mut">{r ? `Checked ${new Date(r.createdAt).toLocaleString()}${r.seconds ? ` · took ${r.seconds < 90 ? `${r.seconds} s` : `${Math.round(r.seconds / 60)} min`}` : ""} · repeats weekly` : "What is broken, hidden from Google or slow on your website."}</div>
        </div>
        <div className="sa-row sa-noprint">
          {r && <button className="sa-btn" onClick={print}>Save as PDF</button>}
          <button className="sa-btn pri" onClick={start} disabled={starting || !!running}>{running ? "Audit running" : starting ? "Starting" : "Run audit"}</button>
        </div>
      </div>

      {running && <Progress job={job && job.id !== running.sinceJob ? job : null} startedAt={running.startedAt} />}
      {failed && <div className="sa-note err" role="alert">{failed}</div>}
      {jobProblem && (
        <div className="sa-note err" role="alert">
          <b>{jobProblem.stalled ? "The last audit stopped responding." : jobProblem.error?.message ?? "The last audit failed."}</b>
          <div className="sa-mut sa-sm">{jobProblem.error?.hint ?? "Run it again."}{jobProblem.error?.cause ? ` Details: ${jobProblem.error.cause}` : ""}</div>
        </div>
      )}
      {abandoned && <div className="sa-note">The browser tests for this report never finished. The page and link checks below are complete. Run the audit again for speed results.</div>}

      {!data ? (
        !failed && <div className="sa-box sa-pad sa-mut" aria-busy="true">Loading your report</div>
      ) : !data.schemaReady ? (
        <div className="sa-note">Audits are not set up on this database yet (migration 020).</div>
      ) : !r ? (
        <div className="sa-box sa-pad">
          <h2>No audit yet</h2>
          <p className="sa-mut">The first one reads up to 200 pages, checks your links and tests a sample in a real browser. It usually takes 5 to 15 minutes.</p>
          <button className="sa-btn pri" onClick={start} disabled={starting || !!running}>Run the first audit</button>
        </div>
      ) : (
        <>
          <div className="sa-tabs sa-noprint" role="tablist">
            {TABS.map(([id, label]) => (
              <button key={id} role="tab" aria-selected={tab === id} className={`sa-tab ${tab === id ? "on" : ""}`} onClick={() => open.tab(id)}>
                {label}{id === "issues" ? ` (${splitIgnored(r.issues, data.ignored).open.length})` : ""}
              </button>
            ))}
          </div>
          {show("overview") && <Overview r={r} history={data.history} open={open} ignoring={ignoring} openArea={openArea} printing={printing} />}
          {show("issues") && <Issues r={r} open={open} ignoring={ignoring} printing={printing} area={area} setArea={setArea} />}
          {show("pages") && <Pages r={r} open={open} printing={printing} />}
          {show("speed") && <Speed r={r} open={open} />}
          {show("stats") && <Statistics r={r} />}
          {show("ai") && <AiTab r={r} ignored={data.ignored} open={open} printing={printing} />}
          {show("search") && <Search />}
          {show("compare") && <Compare r={r} history={data.history} />}
          {show("progress") && <ProgressTab r={r} history={data.history} />}
          {page && <PageDrawer r={r} url={page} ignored={data.ignored} onClose={closePage} />}
        </>
      )}
    </div>
  );
}
