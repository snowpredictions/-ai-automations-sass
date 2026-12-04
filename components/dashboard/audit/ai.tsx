"use client";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { FIELD_NAME, sameUrl, shortUrl, splitIgnored, type PageSuggestion, type Report, type TextField } from "@/lib/audit-view";
import { Box, Copy } from "./ui";
import { plural, type Open } from "./issues";

const FIELDS: TextField[] = ["title", "description", "h1"];

/** "/benefits-of-iso-certification/" reads as "Benefits of iso certification". */
function pageName(url: string): string {
  const path = shortUrl(url);
  if (path === "/") return "Home";
  const last = path.split("?")[0].split("/").filter(Boolean).pop() ?? path;
  const words = last.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function waiting(r: Report): string | null {
  if (r.suggestions?.status === "ok") return null;
  if (r.suggestions) return r.suggestions.message;
  if (r.labPending) return "AI is writing suggestions. They appear when the audit finishes.";
  return "This report has no AI suggestions yet. Run a new audit to get them.";
}

/** One page: the new wording, one line each. The old wording and the extra ideas stay folded
 *  away until somebody asks for them. */
function PageFixes({ r, s, ignored, open, printing }: { r: Report; s: PageSuggestion; ignored: string[]; open: Open; printing?: boolean }) {
  const [more, setMore] = useState(false);
  const shown = more || !!printing;
  const problems = splitIgnored(r.issues, ignored).open.filter((i) => i.severity !== "info" && i.pages.some((u) => sameUrl(u, s.url)));
  const changed = FIELDS.filter((f) => s.next[f]);
  return (
    <div>
      {changed.map((f) => (
        <div key={f} className="sa-sug">
          <div className="sa-sug-label">{FIELD_NAME[f]}</div>
          <div className="sa-sug-text">
            {s.next[f]}
            {shown && <div className="sa-mut sa-sm">Now: {s.now[f] || "nothing there"}</div>}
          </div>
          <Copy text={s.next[f]!} />
        </div>
      ))}
      {shown && s.add.length > 0 && (
        <div className="sa-sug">
          <div className="sa-sug-label">Add to page</div>
          <ul className="sa-sug-text">{s.add.map((a) => <li key={a}>{a}</li>)}</ul>
        </div>
      )}
      <div className="sa-sug-foot sa-noprint">
        <button className="sa-link" aria-expanded={shown} onClick={() => setMore((v) => !v)}>{more ? "Show less" : "Show current text and more ideas"}</button>
        <button className="sa-link" onClick={() => open.page(s.url)}>{problems.length ? `${plural(problems.length, "problem")} on this page` : "Page details"}</button>
      </div>
    </div>
  );
}

function PagePicker({ r, ignored, open }: { r: Report; ignored: string[]; open: Open }) {
  const pages = r.suggestions?.pages ?? [];
  const [pick, setPick] = useState(0);
  const s = pages[Math.min(pick, pages.length - 1)];
  if (!s) return <div className="sa-pad sa-mut">No page needed new wording this time.</div>;
  return (
    <>
      <div className="sa-picks sa-noprint" role="tablist" aria-label="Page">
        {pages.map((p, n) => <button key={p.url} role="tab" aria-selected={p === s} title={p.url} className={`sa-pick ${p === s ? "on" : ""}`} onClick={() => setPick(n)}>{pageName(p.url)}</button>)}
      </div>
      <PageFixes key={s.url} r={r} s={s} ignored={ignored} open={open} />
    </>
  );
}

const NOTE = "Written by AI. Read before you use it.";

export function AiPanel({ r, ignored, open }: { r: Report; ignored: string[]; open: Open }) {
  const wait = waiting(r);
  return (
    <Box title="AI suggestions" note={NOTE} action={!wait && <button className="sa-link sa-noprint" onClick={() => open.tab("ai")}>Article ideas</button>}>
      {wait ? <div className="sa-pad sa-mut">{wait}</div> : <PagePicker r={r} ignored={ignored} open={open} />}
    </Box>
  );
}

export function AiTab({ r, ignored, open, printing }: { r: Report; ignored: string[]; open: Open; printing?: boolean }) {
  const { toast } = useStore();
  const [sent, setSent] = useState<Record<string, "busy" | "done">>({});
  const wait = waiting(r);
  const s = r.suggestions;

  const write = async (title: string) => {
    setSent((x) => ({ ...x, [title]: "busy" }));
    const res = await fetch("/api/agents/trigger", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "keyword", topic: title, chain: true }) }).then((x) => x.json()).catch(() => null);
    if (res?.ok) { setSent((x) => ({ ...x, [title]: "done" })); toast("Started. The draft will wait for your approval."); }
    else { setSent(({ [title]: _, ...rest }) => rest); toast(res?.error || "Could not start the article.", "error"); }
  };

  if (wait || !s) return <Box title="AI suggestions"><div className="sa-pad sa-mut">{wait}</div></Box>;
  return (
    <>
      <Box title="New wording for your pages" note={NOTE}>
        {printing
          ? s.pages.map((p) => <div key={p.url}><div className="sa-pad sa-url"><b>{p.url}</b></div><PageFixes r={r} s={p} ignored={ignored} open={open} printing /></div>)
          : <PagePicker r={r} ignored={ignored} open={open} />}
      </Box>
      {s.searches.length > 0 && (
        <Box title="What people searched on Google">
          <div className="sa-pad sa-row">{s.searches.slice(0, 12).map((q) => <span key={q.query} className="sa-pick" style={{ cursor: "default" }} title={`Shown ${q.impressions.toLocaleString()} times`}>{q.query}</span>)}</div>
        </Box>
      )}
      {s.articles.length > 0 && (
        <Box title="Article ideas" note="The draft waits for your approval.">
          {s.articles.map((a) => (
            <div key={a.title} className="sa-idea">
              <span title={a.why}>{a.title}</span>
              <button className="sa-more sa-noprint" disabled={!!sent[a.title]} onClick={() => write(a.title)}>{sent[a.title] === "done" ? "Started" : sent[a.title] ? "Starting" : "Write"}</button>
            </div>
          ))}
        </Box>
      )}
    </>
  );
}
