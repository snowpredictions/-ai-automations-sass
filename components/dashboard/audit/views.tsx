"use client";
import { useEffect, useState } from "react";
import {
  average, causes, formatBytes, formatMetric, pageState, PAGE_STATES, rate, sameUrl, shortUrl, splitIgnored, statistics,
  type LabPage, type Metric, type Report,
} from "@/lib/audit-view";
import { Box, Drawer, Gauge, RATING_WORD, tone, Value } from "./ui";
import { plural, type Open } from "./issues";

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

const SCORE_LABEL = [["accessibility", "Accessibility"], ["bestPractices", "Best practices"], ["seo", "SEO checks"], ["agentic", "AI agent readiness"]] as const;

const FIELD: ["lcp" | "inp" | "cls" | "ttfb", string, string][] = [
  ["lcp", "Main content appears", "LCP · good up to 2.5 s"],
  ["inp", "Response to a tap", "INP · good up to 200 ms"],
  ["cls", "Layout stability", "CLS · good up to 0.1"],
  ["ttfb", "Server answers", "TTFB · good up to 800 ms"],
];

const seconds = (n: number | null | undefined) => (n == null ? "—" : `${(n / 1000).toFixed(1)} s`);

export function Speed({ r, open }: { r: Report; open: Open }) {
  const f = r.field;
  const ok = r.lab.filter((p) => p.ok);
  const lab = r.lab.filter((p) => p.lighthouse);
  const psi = r.psi;
  const home = ok.find((p) => p.desktop);
  const weighed = ok.filter((p) => p.weight);
  const types = new Map<string, { requests: number; bytes: number }>();
  for (const p of weighed) for (const t of p.weight!.byType) {
    const row = types.get(t.type) ?? { requests: 0, bytes: 0 };
    types.set(t.type, { requests: row.requests + t.requests, bytes: row.bytes + t.bytes });
  }
  const byType = Array.from(types).sort((a, b) => b[1].bytes - a[1].bytes);
  const heaviest = byType[0]?.[1].bytes || 1;
  const blamed = causes(ok);
  const rendered = ok.filter((p) => p.rendered);

  return (
    <>
      <Box title="Google performance score" note="Google PageSpeed Insights, home page. 90 or more is good.">
        {psi?.status === "ok" ? (
          <div className="sa-g3 sa-pad">
            {([["Phone", psi.mobile], ["Desktop", psi.desktop]] as const).map(([name, run]) => (
              <div key={name}>
                <b>{name}</b>
                {run?.score != null ? <Gauge value={run.score} label={`${name} performance`} unit="" /> : <p className="sa-mut">Google returned no score.</p>}
                {run && [["First content", seconds(run.fcpMs)], ["Main content", seconds(run.lcpMs)], ["Blocked time", run.tbtMs == null ? "—" : `${run.tbtMs.toLocaleString()} ms`], ["Layout shift", run.cls == null ? "—" : run.cls.toFixed(2)], ["Speed index", seconds(run.speedIndexMs)]].map(([k, v]) => <div key={k} className="sa-kv"><span className="sa-mut">{k}</span><span>{v}</span></div>)}
              </div>
            ))}
          </div>
        ) : <div className="sa-pad sa-mut">{psi?.message ?? (r.labPending ? "Being fetched." : "Not part of this report. Run a new audit.")}</div>}
      </Box>

      {lab.length > 0 && (
        <div className="sa-g3">
          {SCORE_LABEL.map(([key, label]) => {
            const n = average(lab.map((p) => p.lighthouse!.scores[key]));
            return (
              <section key={key} className="sa-box sa-pad">
                <h2>{label}</h2>
                {n == null ? <p className="sa-mut">Not measured.</p> : <Gauge value={n} label={label} unit="" />}
                <div className="sa-mut sa-sm" style={{ textAlign: "center" }}>Lighthouse, average of {plural(lab.length, "page")}</div>
              </section>
            );
          })}
        </div>
      )}

      {ok.length > 0 && (
        <div className="sa-g3">
          {([["lcp", "Main content appears", "LCP · good up to 2.5 s", average(ok.map((p) => p.lcpMs))], ["ttfb", "Server answers", "TTFB · good up to 800 ms", average(ok.map((p) => p.ttfbMs))], ["cls", "Layout stability", "CLS · good up to 0.1", ok.some((p) => p.cls != null) ? ok.reduce((n, p) => n + (p.cls ?? 0), 0) / ok.filter((p) => p.cls != null).length : null]] as const).map(([m, label, hint, v]) => (
            <section key={m} className="sa-box sa-pad">
              <h2>{label}</h2>
              <div className="sa-num"><Value metric={m as Metric} value={v} /></div>
              <div className="sa-sm"><b>{RATING_WORD[rate(m as Metric, v)]}</b></div>
              <div className="sa-mut sa-sm">{hint} · test phone, average</div>
            </section>
          ))}
        </div>
      )}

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

      <Box title="Test phone, page by page" note="A simulated mid-range phone on a slow 4G connection. Good for finding causes; it is not what every visitor feels.">
        {r.lab.length ? (
          <div className="sa-scroll"><table>
            <thead><tr><th>Page</th><th className="r">Main content</th><th className="r">Server</th><th className="r">Layout shift</th><th className="r">Weight</th><th className="r">Requests</th><th className="r">Console errors</th></tr></thead>
            <tbody>
              {r.lab.map((p) => (
                <tr key={p.url} {...press(() => open.page(p.url))}>
                  <td className="sa-url">{shortUrl(p.url)}{!p.ok && <div className="sa-mut sa-sm">{p.error}</div>}</td>
                  <td className="r"><Value metric="lcp" value={p.lcpMs} /></td>
                  <td className="r"><Value metric="ttfb" value={p.ttfbMs} /></td>
                  <td className="r"><Value metric="cls" value={p.cls} /></td>
                  <td className="r">{formatBytes(p.weight?.bytes)}</td>
                  <td className="r">{p.requests?.total ?? "—"}</td>
                  <td className="r">{p.console?.errors ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        ) : <div className="sa-pad sa-mut">{r.labPending ? "Tests are running." : "No browser results in this report."}</div>}
      </Box>

      {home?.desktop && (
        <Box title="Phone against desktop" note={`${shortUrl(home.url)} · desktop without any slowing down`}>
          <div className="sa-scroll"><table>
            <thead><tr><th>Measure</th><th className="r">Test phone</th><th className="r">Desktop</th></tr></thead>
            <tbody>
              <tr><td>Main content appears</td><td className="r"><Value metric="lcp" value={home.lcpMs} /></td><td className="r"><Value metric="lcp" value={home.desktop.lcpMs} /></td></tr>
              <tr><td>Layout shift</td><td className="r"><Value metric="cls" value={home.cls} /></td><td className="r"><Value metric="cls" value={home.desktop.cls} /></td></tr>
            </tbody>
          </table></div>
        </Box>
      )}

      {byType.length > 0 && (
        <Box title="What your pages download" note={`Added up over ${plural(weighed.length, "tested page")}. Files from other servers that hide their size are counted but not weighed.`}>
          <div className="sa-pad">
            {byType.map(([type, t]) => <div key={type} className="sa-kv" style={{ display: "grid", gridTemplateColumns: "90px minmax(0,1fr) 150px", alignItems: "center" }}><span>{type}</span><div className="sa-bar sa-acc"><i style={{ width: `${(t.bytes / heaviest) * 100}%` }} /></div><span className="sa-mut" style={{ textAlign: "right" }}>{formatBytes(t.bytes)} · {t.requests}</span></div>)}
          </div>
        </Box>
      )}

      {blamed.length > 0 && (
        <Box title="What Chrome says is slowing you down">
          <div className="sa-scroll"><table><tbody>
            {blamed.map((c) => <tr key={c.name}><td><b>{c.title}</b><div className="sa-mut sa-sm">{c.description}</div></td><td className="r"><button className="sa-link" onClick={() => open.page(c.pages[0])}>{plural(c.pages.length, "page")}</button></td></tr>)}
          </tbody></table></div>
        </Box>
      )}

      {rendered.length > 0 && (
        <Box title="JavaScript impact" note="Words in the page as the server sends it, against words after scripts have run. A big gap means some readers, including some AI crawlers, may miss content.">
          <div className="sa-scroll"><table>
            <thead><tr><th>Page</th><th className="r">Words sent</th><th className="r">Words after scripts</th><th>Main heading seen</th><th className="r">Images without alt</th></tr></thead>
            <tbody>
              {rendered.map((p) => {
                const sent = r.pages.find((x) => sameUrl(x.url, p.url))?.words ?? null;
                const after = p.rendered!.words;
                const gap = sent != null && after > 50 && sent < after * 0.7;
                return (
                  <tr key={p.url} {...press(() => open.page(p.url))}>
                    <td className="sa-url">{shortUrl(p.url)}</td>
                    <td className="r">{sent ?? "—"}</td>
                    <td className={`r ${gap ? "sa-mid" : ""}`}>{after}</td>
                    <td className="sa-url">{p.rendered!.h1[0] || <span className="sa-mid">None</span>}</td>
                    <td className="r">{p.rendered!.imagesNoAlt} of {p.rendered!.images}</td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        </Box>
      )}
    </>
  );
}

export function PageDrawer({ r, url, ignored, onClose }: { r: Report; url: string; ignored: string[]; onClose: () => void }) {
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
      {!!found.length && <section><h3>Problems on this page</h3><ul>{found.map((i) => <li key={i.id}><b>{i.what}</b><div className="sa-mut sa-sm">Fix: {i.fix}</div></li>)}</ul></section>}
      {lab?.weight && <section><h3>Heaviest files ({formatBytes(lab.weight.bytes)} in {lab.weight.requests} requests)</h3><ul>{lab.weight.largest.map((f) => <li key={f.url}><span className="sa-url">{f.url}</span> <span className="sa-mut">({f.type}, {formatBytes(f.bytes)})</span></li>)}</ul></section>}
      {!!lab?.insights.length && <section><h3>What slows it down</h3><ul>{lab.insights.map((i) => <li key={i.name}><b>{i.title ?? i.name}</b><div className="sa-mut sa-sm">{i.description}</div></li>)}</ul></section>}
      {!!lab?.lighthouse?.failed.length && <section><h3>Failed browser checks</h3><ul>{lab.lighthouse.failed.map((f) => <li key={f.id}><b>{f.title}</b>{f.nodes.map((n, k) => <code className="sa-code" key={k}>{n}</code>)}</li>)}</ul></section>}
      {!!lab?.console?.samples.length && <section><h3>Errors in the browser console</h3>{lab.console.samples.map((s) => <code className="sa-code" key={s}>{s}</code>)}</section>}
      {!!lab?.requests?.failed.length && <section><h3>Files that failed to load</h3><ul>{lab.requests.failed.map((f, k) => <li key={k}><span className="sa-url">{f.url}</span> <span className="sa-mut">({f.status})</span></li>)}</ul></section>}
    </Drawer>
  );
}

export function Pages({ r, open, printing }: { r: Report; open: Open; printing: boolean }) {
  const [q, setQ] = useState("");
  const [only, setOnly] = useState("all");
  const [limit, setLimit] = useState(50);
  const rows = r.pages.filter((p) => printing || ((only === "all" || pageState(p) === only) && p.url.toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <>
      <div className="sa-row sa-noprint">
        <input className="sa-input" style={{ minWidth: 240 }} placeholder="Search by address" aria-label="Search pages" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="sa-input" aria-label="State" value={only} onChange={(e) => setOnly(e.target.value)}>
          <option value="all">All pages ({r.pages.length})</option>
          {PAGE_STATES.map((s) => <option key={s} value={s}>{s} ({r.pages.filter((p) => pageState(p) === s).length})</option>)}
        </select>
      </div>
      <Box title="Crawled pages" note="Select a page for its problems, screenshot and files.">
        <div className="sa-scroll"><table>
          <thead><tr><th>Address</th><th>State</th><th className="r">Status</th><th className="r">Clicks deep</th><th className="r">Answer</th><th className="r">Words</th><th className="r">Links in</th><th className="r">Links out</th></tr></thead>
          <tbody>
            {rows.slice(0, printing ? rows.length : limit).map((p) => (
              <tr key={p.url} {...press(() => open.page(p.url))}>
                <td className="sa-url">{shortUrl(p.url)}</td>
                <td><span className={pageState(p) === "Healthy" ? "sa-good" : pageState(p) === "Broken" ? "sa-bad" : "sa-mid"}>{pageState(p)}</span></td>
                <td className="r">{p.status ?? "—"}</td>
                <td className="r">{p.depth ?? "—"}</td>
                <td className="r">{p.ms != null ? formatMetric("ttfb", p.ms) : "—"}</td>
                <td className="r">{p.words ?? "—"}</td>
                <td className="r">{p.inLinks ?? "—"}</td>
                <td className="r">{p.outLinks ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
        {!printing && rows.length > limit && <div className="sa-pad"><button className="sa-btn" onClick={() => setLimit((n) => n + 50)}>Show more ({rows.length - limit} left)</button></div>}
      </Box>
    </>
  );
}

const BAR = { good: "sa-good", mid: "sa-mid", bad: "sa-bad", none: "sa-acc" } as const;

export function Statistics({ r }: { r: Report }) {
  const charts = statistics(r.pages).filter((c) => c.rows.length);
  if (r.links) charts.push({ title: "Links and images checked", rows: [{ label: "Working", tone: "good", n: Math.max(0, r.links.checked - r.links.broken.length) }, { label: "Broken", tone: "bad", n: r.links.broken.length }] });
  if (!charts.length) return <Box title="Statistics"><div className="sa-pad sa-mut">This report has no per-page measurements. Run a new audit.</div></Box>;
  return (
    <div className="sa-g3">
      {charts.map((c) => {
        const max = Math.max(1, ...c.rows.map((x) => x.n));
        return (
          <Box key={c.title} title={c.title}>
            <div className="sa-pad">{c.rows.map((x) => <div key={x.label} className="sa-hb"><span>{x.label}</span><div className={`sa-bar ${BAR[x.tone]}`}><i style={{ width: `${(x.n / max) * 100}%` }} /></div><b style={{ textAlign: "right" }}>{x.n.toLocaleString()}</b></div>)}</div>
          </Box>
        );
      })}
    </div>
  );
}
