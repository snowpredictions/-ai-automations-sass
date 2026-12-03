"use client";
import { useEffect, useRef, useState } from "react";
import { formatMetric, jobFraction, PHASES, rate, type AuditJob, type Metric, type Rating, type Severity } from "@/lib/audit-view";

/** The Audit page's look. Deliberately quiet: flat surfaces, hairline rules, one accent, colour
 *  used only to mean something (red / amber / green), numbers aligned in tables. */
export const CSS = `
.sa{--sa-acc:#4f7cff;--sa-bad:#e5484d;--sa-mid:#d99a06;--sa-ok:#2f9e63;display:flex;flex-direction:column;gap:20px;max-width:1120px;font-size:13.5px;line-height:1.55;color:var(--lx-text)}
.sa h1{font-size:20px;font-weight:650;letter-spacing:-.01em;margin:0}
.sa h2{font-size:14px;font-weight:650;margin:0}
.sa-mut{color:var(--lx-mut)} .sa-sm{font-size:12px}
.sa-head{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end;justify-content:space-between}
.sa-btn{border:1px solid var(--lx-border);background:var(--lx-card);color:var(--lx-text);border-radius:7px;padding:7px 13px;font-size:13px;font-weight:550;cursor:pointer}
.sa-btn:hover:not(:disabled){border-color:var(--lx-mut)} .sa-btn:disabled{opacity:.55;cursor:default}
.sa-btn.pri{background:var(--sa-acc);border-color:var(--sa-acc);color:#fff}
.sa-link{background:none;border:0;padding:0;color:var(--sa-acc);font:inherit;cursor:pointer;text-align:left}
.sa-link:hover{text-decoration:underline}
.sa-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.sa-tabs{display:flex;gap:22px;border-bottom:1px solid var(--lx-border);overflow-x:auto}
.sa-tab{background:none;border:0;border-bottom:2px solid transparent;margin-bottom:-1px;padding:0 0 9px;color:var(--lx-mut);font:inherit;font-weight:550;white-space:nowrap;cursor:pointer}
.sa-tab.on{color:var(--lx-text);border-bottom-color:var(--sa-acc)}
.sa-box{border:1px solid var(--lx-border);border-radius:10px;background:var(--lx-card)}
.sa-box>header{display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:baseline;padding:13px 16px;border-bottom:1px solid var(--lx-border)}
.sa-pad{padding:14px 16px}
.sa-summary{display:grid;grid-template-columns:minmax(220px,1.3fr) repeat(4,minmax(110px,1fr));overflow:hidden}
.sa-summary>div{padding:16px;border-left:1px solid var(--lx-border)} .sa-summary>div:first-child{border-left:0}
.sa-num{font-size:26px;font-weight:650;letter-spacing:-.02em;font-variant-numeric:tabular-nums;line-height:1.2}
.sa-score{font-size:44px}
@media (max-width:820px){.sa-summary{grid-template-columns:1fr 1fr}.sa-summary>div{border-top:1px solid var(--lx-border)}.sa-summary>div:first-child{grid-column:1/-1;border-top:0}.sa-summary>div:nth-child(even){border-left:0}}
.sa-two{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:20px;align-items:start}
.sa-scroll{overflow-x:auto}
.sa table{width:100%;border-collapse:collapse}
.sa th{text-align:left;font-size:11.5px;font-weight:600;color:var(--lx-mut);padding:9px 16px;border-bottom:1px solid var(--lx-border);white-space:nowrap}
.sa td{padding:10px 16px;border-bottom:1px solid var(--lx-border);vertical-align:top}
.sa tr:last-child td{border-bottom:0}
.sa tbody tr.go{cursor:pointer} .sa tbody tr.go:hover,.sa tbody tr.go:focus-visible{background:rgba(127,140,170,.08);outline:none}
.sa .r{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.sa-url{word-break:break-word;overflow-wrap:anywhere}
.sa-dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:8px;flex:none}
.sa .sa-bad,.sa .sa-poor{color:var(--sa-bad)} .sa .sa-mid{color:var(--sa-mid)} .sa .sa-good{color:var(--sa-ok)} .sa .sa-none{color:var(--lx-mut)}
.sa-bar{height:6px;border-radius:3px;background:var(--lx-border);overflow:hidden} .sa-bar>i{display:block;height:100%;background:currentColor}
.sa select.sa-input,.sa input.sa-input{width:auto}
.sa-input{border:1px solid var(--lx-border);background:var(--lx-in);color:var(--lx-text);border-radius:7px;padding:7px 11px;font:inherit;max-width:100%}
.sa-note{border:1px solid var(--lx-border);border-left:3px solid var(--sa-mid);border-radius:8px;padding:11px 14px;background:var(--lx-card)}
.sa-note.err{border-left-color:var(--sa-bad)} .sa-note.info{border-left-color:var(--sa-acc)}
.sa-veil{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:60}
.sa-drawer{position:fixed;top:0;right:0;bottom:0;width:min(560px,100%);background:var(--lx-panel);border-left:1px solid var(--lx-border);z-index:61;display:flex;flex-direction:column;animation:saIn .18s ease-out}
@keyframes saIn{from{transform:translateX(24px);opacity:0}}
@media (prefers-reduced-motion:reduce){.sa-drawer{animation:none}}
.sa-drawer>header{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:16px 18px;border-bottom:1px solid var(--lx-border)}
.sa-drawer>div{overflow-y:auto;padding:16px 18px;display:flex;flex-direction:column;gap:18px}
.sa-drawer h3{font-size:12px;font-weight:650;color:var(--lx-mut);margin:0 0 5px}
.sa-drawer ul{margin:0;padding-left:18px;list-style:disc} .sa-drawer li{margin:3px 0;word-break:break-word}
.sa-code{display:block;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11.5px;background:var(--lx-in);border:1px solid var(--lx-border);border-radius:6px;padding:6px 8px;margin-top:4px;white-space:pre-wrap;word-break:break-all}
.sa-shot{width:180px;border:1px solid var(--lx-border);border-radius:10px;display:block}
@media print{
  body *{visibility:hidden} .sa,.sa *{visibility:visible}
  .sa{position:absolute;left:0;top:0;width:100%;max-width:none;--lx-text:#111;--lx-mut:#555;--lx-card:#fff;--lx-in:#fff;--lx-border:#ccc}
  .sa-noprint{display:none!important} .sa tr{break-inside:avoid}
}
`;

export const SEVERITY: Record<Severity, { label: string; cls: string }> = {
  block: { label: "Error", cls: "sa-bad" },
  warn: { label: "Warning", cls: "sa-mid" },
  info: { label: "Note", cls: "sa-none" },
};
export const RATING_WORD: Record<Rating, string> = { good: "Good", mid: "Needs improvement", poor: "Poor", none: "Not measured" };

export function Dot({ severity }: { severity: Severity }) {
  return <span className={`sa-dot ${SEVERITY[severity].cls}`} style={{ background: "currentColor" }} title={SEVERITY[severity].label} role="img" aria-label={SEVERITY[severity].label} />;
}

export function Value({ metric, value }: { metric: Metric; value: number | null | undefined }) {
  const r = rate(metric, value);
  return <span className={`sa-${r}`} title={RATING_WORD[r]}>{formatMetric(metric, value)}</span>;
}

export function Box({ title, note, action, children }: { title: string; note?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="sa-box">
      <header>
        <div><h2>{title}</h2>{note && <div className="sa-mut sa-sm">{note}</div>}</div>
        {action}
      </header>
      {children}
    </section>
  );
}

/** Details open beside the list, so the reader never loses their place. Escape closes it and
 *  focus goes back to where it was. */
export function Drawer({ title, subtitle, onClose, children }: { title: React.ReactNode; subtitle?: React.ReactNode; onClose: () => void; children: React.ReactNode }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      before?.focus?.();
    };
  }, [onClose]);
  return (
    <>
      <div className="sa-veil sa-noprint" onClick={onClose} />
      <aside className="sa-drawer sa-noprint" role="dialog" aria-modal="true">
        <header>
          <div style={{ minWidth: 0 }}><h2 className="sa-url">{title}</h2>{subtitle && <div className="sa-mut sa-sm">{subtitle}</div>}</div>
          <button ref={close} className="sa-btn" onClick={onClose}>Close</button>
        </header>
        <div>{children}</div>
      </aside>
    </>
  );
}

export function Progress({ job, startedAt }: { job: AuditJob | null; startedAt: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = Math.max(0, Math.round((now - startedAt) / 1000));
  const pct = job ? Math.round(jobFraction(job.progress) * 100) : 0;
  const at = PHASES.findIndex((p) => p.id === job?.progress.phase);
  return (
    <div className="sa-box sa-pad sa-noprint" role="status" aria-live="polite">
      <div className="sa-row" style={{ justifyContent: "space-between" }}>
        <b>{job ? job.progress.label ?? "Starting" : "Waiting for a free worker"}</b>
        <span className="sa-mut sa-sm">{at >= 0 ? `Step ${at + 1} of ${PHASES.length} · ` : ""}{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}</span>
      </div>
      <div className="sa-bar" style={{ marginTop: 10, color: "var(--sa-acc)" }}><i style={{ width: `${Math.max(2, pct)}%`, transition: "width .6s ease" }} /></div>
      <div className="sa-mut sa-sm" style={{ marginTop: 8 }}>You can leave this page. The audit carries on and the report will be here.</div>
    </div>
  );
}
