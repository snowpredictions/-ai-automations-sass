"use client";
import { useState } from "react";
import { aiFixesFor, FIELD_NAME, shortUrl, splitIgnored, whyItMatters, type Issue, type Report, type Severity } from "@/lib/audit-view";
import { Box, Copy, SEVERITY, UrlList } from "./ui";

export type TabId = "overview" | "issues" | "pages" | "speed" | "stats" | "ai" | "search" | "compare" | "progress";
export type Open = { page: (url: string) => void; tab: (t: TabId) => void };
export type Ignoring = { ignored: string[]; canIgnore: boolean; toggle: (i: Issue) => void };

export const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const ICON: Record<Severity, string> = { block: "!", warn: "▲", info: "i" };

export function BeforeAfter({ now, next }: { now: string; next: string }) {
  return (
    <div className="sa-ba">
      <div><div className="sa-mut sa-sm">Now</div>{now || <span className="sa-mut">Nothing there</span>}</div>
      <div className="new"><div className="sa-row" style={{ justifyContent: "space-between" }}><span className="sa-good sa-sm">AI suggests</span><Copy text={next} /></div><b>{next}</b></div>
    </div>
  );
}

/** One finding. "Why and how to fix" opens in place: the reason, the fix, the AI's own text
 *  where the finding is about wording, and the pages it is on. */
function IssueRow({ r, issue: i, open, ignoring, printing }: { r: Report; issue: Issue; open: Open; ignoring: Ignoring; printing?: boolean }) {
  const [shown, setShown] = useState(false);
  const expanded = shown || !!printing;
  const kind = i.id === "broken-internal-link" ? "internal" : i.id === "broken-external-link" ? "external" : i.id === "broken-image" ? "image" : null;
  const broken = kind ? r.links?.broken.filter((b) => b.kind === kind) ?? [] : [];
  const fixes = aiFixesFor(i, r.suggestions);
  const isHidden = ignoring.ignored.includes(i.id);
  return (
    <div className="sa-iss">
      <span className={`sa-ic ${SEVERITY[i.severity].cls}`} title={SEVERITY[i.severity].label} role="img" aria-label={SEVERITY[i.severity].label}>{ICON[i.severity]}</span>
      <div style={{ minWidth: 0 }}>
        <div className="sa-what">{i.what}</div>
        <div className="sa-meta">
          <span className={SEVERITY[i.severity].cls}><b>{SEVERITY[i.severity].label}</b></span>
          <span className="sa-mut">{i.category ?? "Other"}</span>
          <span className="sa-mut">{plural(i.count, "page")}</span>
          <button className="sa-more sa-noprint" aria-expanded={expanded} onClick={() => setShown((v) => !v)}>{shown ? "Close" : "Why and how to fix"}</button>
        </div>
      </div>
      {expanded && (
        <div className="sa-fix">
          <div><b>Why it matters:</b> {whyItMatters(i.category)}</div>
          <div><b>How to fix:</b> {i.fix}</div>
          {fixes.slice(0, printing ? fixes.length : 3).map((f) => (
            <div key={f.url + f.field}><div className="sa-sm sa-mut sa-url">{FIELD_NAME[f.field]} · {shortUrl(f.url)}</div><BeforeAfter now={f.now} next={f.next} /></div>
          ))}
          {broken.length > 0 && (
            <div><b>Broken addresses</b><ul>{broken.slice(0, 20).map((b) => <li key={b.url}><span className="sa-url">{b.url}</span> <span className="sa-mut">({b.status}, linked from {shortUrl(b.from[0] ?? "")})</span></li>)}</ul></div>
          )}
          <div>
            <b>Where it happens</b>
            {printing ? <ul>{i.pages.slice(0, 20).map((u) => <li key={u} className="sa-url">{u}</li>)}</ul> : <UrlList urls={i.pages.slice(0, 8)} onPick={open.page} />}
            {i.count > Math.min(i.pages.length, printing ? 20 : 8) && <div className="sa-mut sa-sm">Showing {Math.min(i.pages.length, printing ? 20 : 8)} of {i.count}.</div>}
          </div>
          {ignoring.canIgnore && (
            <div className="sa-row sa-noprint">
              <button className="sa-btn" onClick={() => ignoring.toggle(i)}>{isHidden ? "Put back on my list" : "Ignore this"}</button>
              <span className="sa-mut sa-sm">Fixed it? Run the audit again and it disappears by itself.</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function IssueList(props: { r: Report; issues: Issue[]; open: Open; ignoring: Ignoring; printing?: boolean }) {
  const { issues, ...rest } = props;
  return <div>{issues.map((i) => <IssueRow key={`${props.r.id}-${i.id}`} issue={i} {...rest} />)}</div>;
}

export function Issues({ r, open, ignoring, printing, area, setArea }: { r: Report; open: Open; ignoring: Ignoring; printing: boolean; area: string; setArea: (a: string) => void }) {
  const [sev, setSev] = useState<"all" | Severity>("all");
  const [showHidden, setShowHidden] = useState(false);
  const { open: issues, hidden } = splitIgnored(r.issues, ignoring.ignored);
  const inArea = issues.filter((i) => printing || area === "all" || i.category === area);
  const shown = inArea.filter((i) => printing || sev === "all" || i.severity === sev);
  const areas = Array.from(new Set([...issues.map((i) => i.category ?? "Other"), ...(area === "all" ? [] : [area])])).sort();
  return (
    <>
      <div className="sa-row sa-noprint">
        {([["all", "All"], ["block", "Errors"], ["warn", "Warnings"], ["info", "Notices"]] as const).map(([id, label]) => (
          <button key={id} className={`sa-btn ${sev === id ? "pri" : ""}`} aria-pressed={sev === id} onClick={() => setSev(id)}>{label} {id === "all" ? inArea.length : inArea.filter((i) => i.severity === id).length}</button>
        ))}
        <select className="sa-input" aria-label="Area" value={area} onChange={(e) => setArea(e.target.value)}>
          <option value="all">Every area</option>
          {areas.map((a) => <option key={a}>{a}</option>)}
        </select>
      </div>
      <Box title="Issues" note="The number is how many pages each one touches.">
        {shown.length ? <IssueList r={r} issues={shown} open={open} ignoring={ignoring} printing={printing} /> : <div className="sa-pad sa-mut">Nothing matches.</div>}
      </Box>
      {hidden.length > 0 && !printing && (
        <>
          <button className="sa-link sa-noprint" onClick={() => setShowHidden((v) => !v)}>{showHidden ? "Hide" : "Show"} {plural(hidden.length, "ignored issue")}</button>
          {showHidden && <Box title="Ignored" note="Still counted in the score, kept off your to-do list."><IssueList r={r} issues={hidden} open={open} ignoring={ignoring} /></Box>}
        </>
      )}
    </>
  );
}
