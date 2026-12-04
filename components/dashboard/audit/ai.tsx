"use client";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { FIELD_NAME, sameUrl, shortUrl, splitIgnored, type PageSuggestion, type Report, type TextField } from "@/lib/audit-view";
import { Box, SEVERITY } from "./ui";
import { BeforeAfter, plural, type Open } from "./issues";

const FIELDS: TextField[] = ["title", "description", "h1"];
const pageName = (url: string) => (shortUrl(url) === "/" ? "Home page" : shortUrl(url));

function waiting(r: Report): string | null {
  if (r.suggestions?.status === "ok") return null;
  if (r.suggestions) return r.suggestions.message;
  if (r.labPending) return "AI is writing suggestions. They appear when the audit finishes.";
  return "This report has no AI suggestions yet. Run a new audit to get them.";
}

/** Problems found on one page, then the AI's fix for its wording. */
function PageCoach({ r, s, ignored, open }: { r: Report; s: PageSuggestion; ignored: string[]; open: Open }) {
  const problems = splitIgnored(r.issues, ignored).open.filter((i) => i.severity !== "info" && i.pages.some((u) => sameUrl(u, s.url)));
  const changed = FIELDS.filter((f) => s.next[f]);
  return (
    <div className="sa-pad" style={{ display: "grid", gap: 12 }}>
      <div className="sa-row" style={{ justifyContent: "space-between" }}>
        <b className="sa-url">{pageName(s.url)}</b>
        <button className="sa-link sa-noprint" onClick={() => open.page(s.url)}>Page details</button>
      </div>
      {problems.length > 0 && (
        <div>
          <div className="sa-mut sa-sm">Problems found on this page</div>
          {problems.slice(0, 4).map((i) => <div key={i.id}><span className={`sa-sq ${SEVERITY[i.severity].cls}`} />{i.what}<div className="sa-mut sa-sm" style={{ paddingLeft: 15 }}>Fix: {i.fix}</div></div>)}
          {problems.length > 4 && <button className="sa-link sa-sm" onClick={() => open.page(s.url)}>{plural(problems.length - 4, "more problem")}</button>}
        </div>
      )}
      {s.why && <div>{s.why}</div>}
      {(s.next.title || s.next.description) && (
        <div className="sa-google">
          <div className="sa-mut sa-sm">How it could look in Google · {s.url}</div>
          <b>{s.next.title ?? s.now.title}</b>
          <div className="sa-sm">{s.next.description ?? s.now.description}</div>
        </div>
      )}
      {changed.map((f) => <div key={f}><div className="sa-mut sa-sm">{FIELD_NAME[f]}</div><BeforeAfter now={s.now[f]} next={s.next[f]!} /></div>)}
      {s.add.length > 0 && <div><div className="sa-mut sa-sm">Add to this page</div><ul style={{ margin: "2px 0 0", paddingLeft: 18, listStyle: "disc" }}>{s.add.map((a) => <li key={a}>{a}</li>)}</ul></div>}
    </div>
  );
}

const NOTE = "Written by AI from what your pages say. Check each one before you use it; nothing on your site is changed for you.";

/** On the Overview: one page at a time, problem and fix together. */
export function AiPanel({ r, ignored, open }: { r: Report; ignored: string[]; open: Open }) {
  const wait = waiting(r);
  const pages = r.suggestions?.pages ?? [];
  const [pick, setPick] = useState(0);
  const s = pages[Math.min(pick, pages.length - 1)];
  return (
    <Box title="AI suggestions: problem and fix" note={NOTE} action={!wait && <button className="sa-link sa-noprint" onClick={() => open.tab("ai")}>All suggestions and article ideas</button>}>
      {wait ? <div className="sa-pad sa-mut">{wait}</div> : !s ? <div className="sa-pad sa-mut">No page needed new wording this time.</div> : (
        <>
          <div className="sa-pad sa-row sa-noprint" style={{ paddingBottom: 0 }}>
            {pages.slice(0, 4).map((p, n) => <button key={p.url} className={`sa-btn ${p === s ? "pri" : ""}`} aria-pressed={p === s} onClick={() => setPick(n)}>{pageName(p.url).slice(0, 34)}</button>)}
          </div>
          <PageCoach r={r} s={s} ignored={ignored} open={open} />
        </>
      )}
    </Box>
  );
}

export function AiTab({ r, ignored, open }: { r: Report; ignored: string[]; open: Open }) {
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
      <div className="sa-mut sa-sm">{NOTE}</div>
      {s.articles.length > 0 && (
        <Box title="Articles worth writing" note="Mr. Writer researches the topic, writes a draft and sends it to you for approval.">
          {s.articles.map((a) => (
            <div key={a.title} className="sa-pad sa-row" style={{ justifyContent: "space-between", borderTop: "1px solid var(--lx-border)", flexWrap: "wrap" }}>
              <div style={{ minWidth: 0, flex: "1 1 280px" }}><b>{a.title}</b><div className="sa-mut sa-sm">{a.why}</div></div>
              <button className="sa-btn sa-noprint" disabled={!!sent[a.title]} onClick={() => write(a.title)}>{sent[a.title] === "done" ? "Started" : sent[a.title] ? "Starting" : "Write this article"}</button>
            </div>
          ))}
        </Box>
      )}
      {s.searches.length > 0 && (
        <Box title="What people searched on Google" note="From your Search Console. The AI was shown these.">
          <div className="sa-pad sa-row">{s.searches.map((q) => <span key={q.query} className="sa-btn" style={{ cursor: "default" }}>{q.query} <span className="sa-mut">{q.impressions.toLocaleString()}</span></span>)}</div>
        </Box>
      )}
      {s.pages.map((p) => <section key={p.url} className="sa-box"><PageCoach r={r} s={p} ignored={ignored} open={open} /></section>)}
    </>
  );
}
