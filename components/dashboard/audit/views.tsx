"use client";
import { useEffect, useState } from "react";
import {
  average, diffRuns, formatMetric, rate, scoreWord, shortUrl, sortIssues, splitIgnored, whyItMatters,
  type CrawledPage, type HistoryRow, type Issue, type LabPage, type Metric, type Report, type Severity,
} from "@/lib/audit-view";
import { Box, Dot, Drawer, RATING_WORD, SEVERITY, Value } from "./ui";

export type Open = { issue: (i: Issue) => void; page: (url: string) => void; tab: (t: TabId) => void };
export type TabId = "overview" | "issues" | "speed" | "pages" | "search" | "history";

const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const press = (run: () => void) => ({
  tabIndex: 0,
  className: "go",
  onClick: run,
  onKeyDown: (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      run();
    }
  },
});

function IssueTable({ issues, open }: { issues: Issue[]; open: Open }) {
  return (
    <div className="sa-scroll">
      <table>
        <thead><tr><th>Problem</th><th>Area</th><th className="r">Pages</th></tr></thead>
        <tbody>
          {issues.map((i) => (
            <tr key={i.id} {...press(() => open.issue(i))}>
              <td><Dot severity={i.severity} />{i.what}</td>
              <td className="sa-mut">{i.category ?? "Other"}</td>
              <td className="r">{i.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const SCORE_LABEL = [["accessibility", "Accessibility"], ["bestPractices", "Best practices"], ["seo", "SEO checks"], ["agentic", "AI agent readiness"]] as const;
const tone = (n: number | null) => (n == null ? "sa-none" : n >= 90 ? "sa-good" : n >= 50 ? "sa-mid" : "sa-bad");

function Figure({ label, value, note, cls = "" }: { label: string; value: number | string; note?: string; cls?: string }) {
  return (
    <div>
      <div className="sa-mut sa-sm">{label}</div>
      <div className={`sa-num ${cls}`}>{value}</div>
      {note && <div className="sa-mut sa-sm">{note}</div>}
    </div>
  );
}

export function Overview({ r, ignored, open }: { r: Report; ignored: string[]; open: Open }) {
  const { open: issues } = splitIgnored(r.issues, ignored);
  const todo = issues.filter((i) => i.severity !== "info").slice(0, 5);
  const diff = r.previousScore == null ? null : r.score - r.previousScore;
  const lab = r.lab.filter((p) => p.lighthouse);
  const broken = r.links?.broken.length ?? null;
  const blockedBots = r.aiSearch?.filter((b) => !b.allowed) ?? [];
  return (
    <>
      <div className="sa-box sa-summary">
        <div>
          <div className="sa-mut sa-sm">Site health</div>
          <div className="sa-num sa-score">{r.score}<span className="sa-mut" style={{ fontSize: 16 }}> / 100</span></div>
          <div className="sa-sm">
            <b>{scoreWord(r.score)}</b>
            <span className="sa-mut">{diff == null ? " · first audit" : diff === 0 ? " · no change" : ` · ${diff > 0 ? "up" : "down"} ${Math.abs(diff)} since last time`}</span>
          </div>
        </div>
        <Figure label="Errors" value={r.blocks} cls={r.blocks ? "sa-bad" : ""} note="kinds of problem" />
        <Figure label="Warnings" value={r.warns} cls={r.warns ? "sa-mid" : ""} note="kinds of problem" />
        <Figure label="Pages read" value={r.pagesChecked} note={`${r.lab.filter((p) => p.ok).length} tested in a browser`} />
        <Figure label="Broken links" value={broken ?? "—"} cls={broken ? "sa-bad" : ""} note={r.links ? `${r.links.checked} checked` : "not checked"} />
      </div>

      {diff != null && diff <= -5 && (
        <div className="sa-note err" role="alert">Site health fell {Math.abs(diff)} points since the last audit. <button className="sa-link" onClick={() => open.tab("history")}>See what changed</button></div>
      )}

      <Box title="Do these first" note="Ordered by seriousness, then by how many pages they touch." action={<button className="sa-link sa-noprint" onClick={() => open.tab("issues")}>All {plural(issues.length, "finding")}</button>}>
        {todo.length ? <IssueTable issues={todo} open={open} /> : <div className="sa-pad">No errors or warnings are open.</div>}
      </Box>

      <div className="sa-two">
        <Box title="Browser tests" note={lab.length ? `Average of ${plural(lab.length, "page")}, tested as a phone` : undefined}>
          {lab.length ? (
            <div className="sa-pad" style={{ display: "grid", gap: 12 }}>
              {SCORE_LABEL.map(([key, label]) => {
                const n = average(lab.map((p) => p.lighthouse!.scores[key]));
                return (
                  <div key={key}>
                    <div className="sa-row" style={{ justifyContent: "space-between" }}><span>{label}</span><b className={tone(n)}>{n ?? "—"}</b></div>
                    <div className={`sa-bar ${tone(n)}`}><i style={{ width: `${n ?? 0}%` }} /></div>
                  </div>
                );
              })}
              <div className="sa-mut sa-sm">Scores from Google Lighthouse, run through Chrome DevTools. Open a page under Speed to see what failed.</div>
            </div>
          ) : (
            <div className="sa-pad sa-mut">{r.labPending ? "Running now." : r.engine < 2 ? "This report is from before browser tests. Run a new audit." : "No page could be tested this time."}</div>
          )}
        </Box>

        <Box title="Health by area">
          <table>
            <tbody>
              {/* No real-visitor data means Core Web Vitals was not checked, so it gets no score. */}
              {r.thematic.filter((t) => t.category !== "Core Web Vitals" || r.field?.status === "ok").sort((a, b) => a.health - b.health).map((t) => (
                <tr key={t.category}>
                  <td>{t.category}</td>
                  <td className="sa-mut r">{t.issues ? plural(t.issues, "finding") : "clear"}</td>
                  <td className="r"><b className={tone(t.health)}>{t.health}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Box>
      </div>

      {r.aiSearch && (
        <Box title="Access for AI assistants" note="What your robots.txt allows. This is a rules check, not traffic.">
          <div className="sa-pad">
            {blockedBots.length ? <>Blocked: <b>{blockedBots.map((b) => b.label).join(", ")}</b></> : `All ${r.aiSearch.length} AI crawlers we checked are allowed.`}
          </div>
        </Box>
      )}

      {r.skipped.length > 0 && (
        <Box title="Not covered by this audit">
          <div className="sa-pad sa-mut">{r.skipped.map((s) => <div key={s}>{s}</div>)}</div>
        </Box>
      )}
    </>
  );
}

export function Issues({ r, ignored, open, printing }: { r: Report; ignored: string[]; open: Open; printing: boolean }) {
  const [sev, setSev] = useState<"all" | Severity>("all");
  const [area, setArea] = useState("all");
  const [showHidden, setShowHidden] = useState(false);
  const { open: issues, hidden } = splitIgnored(r.issues, ignored);
  const shown = issues.filter((i) => printing || ((sev === "all" || i.severity === sev) && (area === "all" || i.category === area)));
  const areas = Array.from(new Set(issues.map((i) => i.category ?? "Other"))).sort();
  return (
    <>
      <div className="sa-row sa-noprint">
        <select className="sa-input" aria-label="Seriousness" value={sev} onChange={(e) => setSev(e.target.value as "all" | Severity)}>
          <option value="all">All findings ({issues.length})</option>
          {(["block", "warn", "info"] as const).map((s) => <option key={s} value={s}>{SEVERITY[s].label}s ({issues.filter((i) => i.severity === s).length})</option>)}
        </select>
        <select className="sa-input" aria-label="Area" value={area} onChange={(e) => setArea(e.target.value)}>
          <option value="all">Every area</option>
          {areas.map((a) => <option key={a}>{a}</option>)}
        </select>
      </div>
      <Box title="Findings" note="Select one to see why it matters, how to fix it and where it happens.">
        {shown.length ? <IssueTable issues={shown} open={open} /> : <div className="sa-pad sa-mut">Nothing matches.</div>}
      </Box>
      {hidden.length > 0 && !printing && (
        <>
          <button className="sa-link sa-noprint" onClick={() => setShowHidden((v) => !v)}>{showHidden ? "Hide" : "Show"} {plural(hidden.length, "ignored finding")}</button>
          {showHidden && <Box title="Ignored" note="Still counted in the score, kept off your to-do list."><IssueTable issues={hidden} open={open} /></Box>}
        </>
      )}
    </>
  );
}

export function IssueDrawer({ issue: i, ignored, canIgnore, onIgnore, onClose, openPage, links }: { issue: Issue; ignored: boolean; canIgnore: boolean; onIgnore: () => void; onClose: () => void; openPage: (url: string) => void; links: Report["links"] }) {
  const kind = i.id === "broken-internal-link" ? "internal" : i.id === "broken-external-link" ? "external" : i.id === "broken-image" ? "image" : null;
  const broken = kind ? links?.broken.filter((b) => b.kind === kind) ?? [] : [];
  return (
    <Drawer title={i.what} subtitle={<><Dot severity={i.severity} />{SEVERITY[i.severity].label} · {i.category ?? "Other"}</>} onClose={onClose}>
      <section><h3>Why it matters</h3>{whyItMatters(i.category)}</section>
      <section><h3>How to fix it</h3>{i.fix}</section>
      {broken.length > 0 && (
        <section>
          <h3>Broken addresses</h3>
          <ul>{broken.map((b) => <li key={b.url}><span className="sa-url">{b.url}</span> <span className="sa-mut">({b.status}, linked from {shortUrl(b.from[0] ?? "")})</span></li>)}</ul>
        </section>
      )}
      <section>
        <h3>Where it happens ({i.count})</h3>
        <ul>{i.pages.map((u) => <li key={u}><button className="sa-link sa-url" onClick={() => openPage(u)}>{u}</button></li>)}</ul>
        {i.count > i.pages.length && <div className="sa-mut sa-sm">Showing {i.pages.length} of {i.count}.</div>}
      </section>
      {canIgnore && (
        <section>
          <button className="sa-btn" onClick={onIgnore}>{ignored ? "Put back on my list" : "Ignore this finding"}</button>
          <div className="sa-mut sa-sm" style={{ marginTop: 6 }}>Fixed it? Run the audit again. It disappears by itself once the check passes.</div>
        </section>
      )}
    </Drawer>
  );
}

const FIELD: ["lcp" | "inp" | "cls" | "ttfb", string, string][] = [
  ["lcp", "Main content appears", "LCP · good up to 2.5 s"],
  ["inp", "Response to a tap", "INP · good up to 200 ms"],
  ["cls", "Layout stability", "CLS · good up to 0.1"],
  ["ttfb", "Server answers", "TTFB · good up to 800 ms"],
];

export function Speed({ r, open }: { r: Report; open: Open }) {
  const f = r.field;
  return (
    <>
      <Box title="Your real visitors" note={f?.status === "ok" ? `Chrome users on phones, 28 days${f.period ? ` to ${f.period}` : ""}. Three visits in four are at least this good.` : "From Google's Chrome UX Report"}>
        {f?.status === "ok" ? (
          <div className="sa-scroll"><table><tbody>
            {FIELD.map(([key, label, hint]) => {
              const m = f[key];
              return (
                <tr key={key}>
                  <td>{label}<div className="sa-mut sa-sm">{hint}</div></td>
                  <td className="r"><b><Value metric={key as Metric} value={m?.p75} /></b><div className="sa-mut sa-sm">{RATING_WORD[rate(key, m?.p75)]}</div></td>
                  <td className="r sa-mut">{m?.good != null ? `${m.good}% of visits good` : ""}</td>
                </tr>
              );
            })}
          </tbody></table></div>
        ) : (
          <div className="sa-pad sa-mut">{f?.message ?? (r.labPending ? "Being fetched." : "Not part of this report. Run a new audit.")}</div>
        )}
      </Box>

      <Box title="Lab test, page by page" note="A simulated mid-range phone on a slow 4G connection. Good for finding causes; it is not what every visitor feels.">
        {r.lab.length ? (
          <div className="sa-scroll"><table>
            <thead><tr><th>Page</th><th className="r">Main content</th><th className="r">Server</th><th className="r">Layout shift</th><th className="r">Console errors</th><th className="r">Failed files</th></tr></thead>
            <tbody>
              {r.lab.map((p) => (
                <tr key={p.url} {...press(() => open.page(p.url))}>
                  <td className="sa-url">{shortUrl(p.url)}{!p.ok && <div className="sa-mut sa-sm">{p.error}</div>}</td>
                  <td className="r"><Value metric="lcp" value={p.lcpMs} /></td>
                  <td className="r"><Value metric="ttfb" value={p.ttfbMs} /></td>
                  <td className="r"><Value metric="cls" value={p.cls} /></td>
                  <td className="r">{p.console?.errors ?? "—"}</td>
                  <td className="r">{p.requests?.failed.length ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        ) : (
          <div className="sa-pad sa-mut">{r.labPending ? "Tests are running." : "No browser results in this report."}</div>
        )}
      </Box>
    </>
  );
}

const sameUrl = (a: string, b: string) => a.replace(/\/$/, "") === b.replace(/\/$/, "");

export function PageDrawer({ r, url, ignored, onClose, openIssue }: { r: Report; url: string; ignored: string[]; onClose: () => void; openIssue: (i: Issue) => void }) {
  const page = r.pages.find((p) => sameUrl(p.url, url));
  const lab: LabPage | undefined = r.lab.find((p) => sameUrl(p.url, url));
  const found = splitIgnored(r.issues, ignored).open.filter((i) => i.pages.some((u) => sameUrl(u, url)));
  const [shot, setShot] = useState<string | null>(null);
  const shotUrl = lab?.hasShot ? lab.url : null;
  useEffect(() => {
    setShot(null);
    if (!shotUrl) return;
    let live = true;
    fetch(`/api/site-audit/shot?audit=${r.id}&url=${encodeURIComponent(shotUrl)}`).then((x) => x.json()).then((d) => live && d.ok && setShot(d.image)).catch(() => {});
    return () => { live = false; };
  }, [r.id, shotUrl]);
  return (
    <Drawer title={shortUrl(url)} subtitle={<a className="sa-link" href={url} target="_blank" rel="noreferrer noopener">Open page</a>} onClose={onClose}>
      {page && <section className="sa-mut">Status {page.status ?? "not loaded"}{page.ms != null ? ` · answered in ${page.ms} ms` : ""}{page.words != null ? ` · ${page.words} words` : ""}{page.inLinks != null ? ` · ${plural(page.inLinks, "internal link")} to it` : ""}</section>}
      {lab ? (
        <section className="sa-row" style={{ alignItems: "flex-start", gap: 18 }}>
          {shot && <img className="sa-shot" src={shot} alt={`How ${shortUrl(url)} looks on a phone`} />}
          <div style={{ display: "grid", gap: 8 }}>
            <div>Main content <b><Value metric="lcp" value={lab.lcpMs} /></b></div>
            <div>Server answer <b><Value metric="ttfb" value={lab.ttfbMs} /></b></div>
            <div>Layout shift <b><Value metric="cls" value={lab.cls} /></b></div>
            {lab.lighthouse && SCORE_LABEL.map(([k, label]) => <div key={k}>{label} <b className={tone(lab.lighthouse!.scores[k])}>{lab.lighthouse!.scores[k] ?? "—"}</b></div>)}
          </div>
        </section>
      ) : <section className="sa-mut">This page was read but not tested in the browser. Browser tests cover a sample.</section>}
      {lab?.error && <section className="sa-mut">{lab.error}</section>}
      {!!found.length && <section><h3>Findings on this page</h3><ul>{found.map((i) => <li key={i.id}><button className="sa-link" onClick={() => openIssue(i)}>{i.what}</button></li>)}</ul></section>}
      {!!lab?.insights.length && <section><h3>What slows it down</h3><ul>{lab.insights.map((i) => <li key={i.name}><b>{i.title ?? i.name}</b><div className="sa-mut sa-sm">{i.description}</div></li>)}</ul></section>}
      {!!lab?.lighthouse?.failed.length && <section><h3>Failed browser checks</h3><ul>{lab.lighthouse.failed.map((f) => <li key={f.id}><b>{f.title}</b>{f.nodes.map((n, k) => <code className="sa-code" key={k}>{n}</code>)}</li>)}</ul></section>}
      {!!lab?.console?.samples.length && <section><h3>Errors in the browser console</h3>{lab.console.samples.map((s) => <code className="sa-code" key={s}>{s}</code>)}</section>}
      {!!lab?.requests?.failed.length && <section><h3>Files that failed to load</h3><ul>{lab.requests.failed.map((f, k) => <li key={k}><span className="sa-url">{f.url}</span> <span className="sa-mut">({f.status})</span></li>)}</ul></section>}
    </Drawer>
  );
}

const stateOf = (p: CrawledPage) => (p.status == null || p.status >= 400 ? "Broken" : p.blocked ? "Blocked" : p.redirectedTo ? "Redirects" : p.hasIssue ? "Has findings" : "Healthy");

export function Pages({ r, open, printing }: { r: Report; open: Open; printing: boolean }) {
  const [q, setQ] = useState("");
  const [only, setOnly] = useState("all");
  const [limit, setLimit] = useState(50);
  const rows = r.pages.filter((p) => printing || ((only === "all" || stateOf(p) === only) && p.url.toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <>
      <div className="sa-row sa-noprint">
        <input className="sa-input" style={{ minWidth: 240 }} placeholder="Search by address" aria-label="Search pages" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="sa-input" aria-label="State" value={only} onChange={(e) => setOnly(e.target.value)}>
          <option value="all">All pages ({r.pages.length})</option>
          {["Broken", "Has findings", "Redirects", "Blocked", "Healthy"].map((s) => <option key={s} value={s}>{s} ({r.pages.filter((p) => stateOf(p) === s).length})</option>)}
        </select>
      </div>
      <Box title="Pages">
        <div className="sa-scroll"><table>
          <thead><tr><th>Address</th><th>State</th><th className="r">Status</th><th className="r">Answer</th><th className="r">Words</th><th className="r">Links in</th></tr></thead>
          <tbody>
            {rows.slice(0, printing ? rows.length : limit).map((p) => (
              <tr key={p.url} {...press(() => open.page(p.url))}>
                <td className="sa-url">{shortUrl(p.url)}</td>
                <td><span className={stateOf(p) === "Healthy" ? "sa-good" : stateOf(p) === "Broken" ? "sa-bad" : "sa-mid"}>{stateOf(p)}</span></td>
                <td className="r">{p.status ?? "—"}</td>
                <td className="r">{p.ms != null ? formatMetric("ttfb", p.ms) : "—"}</td>
                <td className="r">{p.words ?? "—"}</td>
                <td className="r">{p.inLinks ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
        {!printing && rows.length > limit && <div className="sa-pad"><button className="sa-btn" onClick={() => setLimit((n) => n + 50)}>Show more ({rows.length - limit} left)</button></div>}
      </Box>
    </>
  );
}

type OldRun = { id: string; issues: { id: string; severity: Severity; what: string; count: number }[] };

export function History({ r, history }: { r: Report; history: HistoryRow[] }) {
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
  const diff = run ? diffRuns(r.issues as OldRun["issues"], run.issues) : null;
  const w = 1000, h = 120;
  const points = history.map((x, i) => `${history.length > 1 ? (i / (history.length - 1)) * w : w / 2},${h - (x.score / 100) * h}`).join(" ");
  return (
    <>
      {history.length > 1 && (
        <Box title="Site health over time" note={`Last ${history.length} audits, scale 0 to 100`}>
          <div className="sa-pad">
            <svg viewBox={`-4 -4 ${w + 8} ${h + 8}`} preserveAspectRatio="none" style={{ width: "100%", height: 130 }} role="img" aria-label={`Score went from ${history[0].score} to ${history[history.length - 1].score}`}>
              {[0, 50, 100].map((v) => <line key={v} x1="0" x2={w} y1={h - (v / 100) * h} y2={h - (v / 100) * h} stroke="var(--lx-border)" vectorEffect="non-scaling-stroke" />)}
              <polyline points={points} fill="none" stroke="var(--sa-acc)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            </svg>
          </div>
        </Box>
      )}
      {older.length > 0 && (
        <Box title="What changed" action={<select className="sa-input sa-noprint" aria-label="Compare with" value={pick} onChange={(e) => setPick(e.target.value)}>{[...older].reverse().map((o) => <option key={o.id} value={o.id}>Compared with {new Date(o.createdAt).toLocaleString()} ({o.score})</option>)}</select>}>
          {diff ? (
            <table><tbody>
              {sortIssues(diff.fixed).map((i) => <tr key={"f" + i.id}><td><span className="sa-good">Fixed</span></td><td>{i.what}</td></tr>)}
              {sortIssues(diff.fresh).map((i) => <tr key={"n" + i.id}><td><span className="sa-bad">New</span></td><td>{i.what}</td></tr>)}
              {!diff.fixed.length && !diff.fresh.length && <tr><td className="sa-mut">The same {plural(diff.still.length, "kind")} of finding as then.</td></tr>}
            </tbody></table>
          ) : <div className="sa-pad sa-mut">{error ?? "Loading"}</div>}
        </Box>
      )}
      <Box title="All audits">
        <div className="sa-scroll"><table>
          <thead><tr><th>When</th><th>Started by</th><th className="r">Pages</th><th className="r">Errors</th><th className="r">Warnings</th><th className="r">Health</th></tr></thead>
          <tbody>{[...history].reverse().map((x) => <tr key={x.id}><td>{new Date(x.createdAt).toLocaleString()}</td><td className="sa-mut">{x.trigger === "schedule" ? "Schedule" : x.trigger === "manual" ? "You" : "—"}</td><td className="r">{x.pagesChecked}</td><td className="r">{x.blocks}</td><td className="r">{x.warns}</td><td className="r"><b>{x.score}</b></td></tr>)}</tbody>
        </table></div>
      </Box>
    </>
  );
}
