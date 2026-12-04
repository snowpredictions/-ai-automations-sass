/** The browser half of the audit: Google's Chrome DevTools MCP, driven by our own code.
 *
 *  NO MODEL IS IN THE LOOP. We are the MCP client and call a fixed list of tools in a fixed
 *  order, so two runs of the same page differ only because the page did.
 *
 *  ONE SERVER AND ONE CHROME PER PAGE, `--isolated`: nothing of one tenant's visit (cookies,
 *  cache, storage) can reach another's, and the memory comes back between pages (Railway killed
 *  the process three times on 2026-09-05 while a browser was kept alive across pages).
 *
 *  EVERY BYTE CHROME SENDS goes through lib/net/proxy.ts. Usage statistics, update checks and
 *  CrUX lookups are off: a customer's URLs are not ours to send anywhere they did not ask.
 *  (CrUX is queried by us, openly, in crux.ts.)
 *
 *  `lighthouse_audit` covers accessibility, SEO, best practices and agentic browsing and is
 *  read from its own report.json. Loading speed comes from the performance trace, whose summary
 *  is TEXT — parsed below against the output of the pinned package version, with the real shape
 *  in devtools.test.ts so a version bump that changes it fails a test, not a customer. */
import { createRequire } from "node:module";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import sharp from "sharp";
import { startGuardProxy } from "../net/proxy.js";
import { PUBLIC_ONLY, type Policy } from "../net/guard.js";

export type LabInsight = { name: string; title: string; description: string };
export type LabMetrics = { lcpMs: number | null; ttfbMs: number | null; cls: number | null; insights: LabInsight[] };
export type ConsoleSummary = { errors: number; samples: string[] };
export type RequestSummary = { total: number; failed: { url: string; status: string }[] };
export type LighthouseFailure = { id: string; category: string; title: string; description: string; nodes: string[] };
export type LighthouseSummary = {
  scores: { accessibility: number | null; bestPractices: number | null; seo: number | null; agentic: number | null };
  failed: LighthouseFailure[];
};

/** What the page looks like once its scripts have run, and what it downloads — read by our own
 *  fixed script inside the page. */
export type RenderedFacts = {
  title: string;
  h1: string[];
  h2: number;
  words: number;
  links: number;
  images: number;
  imagesNoAlt: number;
};
export type PageWeight = {
  requests: number;
  /** Bytes over the wire, only for files whose server reports a size (`sized` of `requests`). */
  bytes: number;
  sized: number;
  byType: { type: string; requests: number; bytes: number }[];
  largest: { url: string; type: string; bytes: number }[];
};
export type DesktopLab = { lcpMs: number | null; cls: number | null };

export type PageLab = LabMetrics & {
  rendered?: RenderedFacts | null;
  weight?: PageWeight | null;
  /** The same load on a desktop with no throttling. Home page only. */
  desktop?: DesktopLab | null;
  url: string;
  ok: boolean;
  /** Why the page was not measured, or which part of it was not. */
  error: string | null;
  console: ConsoleSummary | null;
  requests: RequestSummary | null;
  lighthouse: LighthouseSummary | null;
  /** Mobile screenshot, base64 JPEG. Stored per page, never inside the report row. */
  screenshot: string | null;
};

export type BrowserRun = { ran: boolean; skippedReason: string | null; pages: PageLab[] };

/* ---------------------------------------------------------------- parsers --------------- */

const INSIGHT_TITLE: Record<string, string> = {
  LCPBreakdown: "Largest element is slow to appear",
  LCPDiscovery: "Main image is discovered late",
  RenderBlocking: "Files block the first paint",
  NetworkDependencyTree: "Requests wait on each other in a chain",
  DocumentLatency: "The server is slow to send the page",
  ImageDelivery: "Images are larger than they need to be",
  CLSCulprits: "Content jumps while loading",
  DOMSize: "The page has a very large number of elements",
  ForcedReflow: "Scripts force the layout to be recalculated",
  ThirdParties: "Third-party scripts are using time",
  Viewport: "Mobile viewport is not optimised",
  Cache: "Files are not cached for long enough",
  FontDisplay: "Text waits for fonts",
  DuplicatedJavaScript: "The same JavaScript is shipped twice",
  LegacyJavaScript: "JavaScript is built for very old browsers",
  SlowCSSSelector: "Some style rules are slow",
  INPBreakdown: "Response to taps is slow",
};

export function insightTitle(name: string): string {
  return INSIGHT_TITLE[name] ?? name.replace(/([a-z])([A-Z])/g, "$1 $2");
}

const stripLinks = (s: string) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim();

export function parseTrace(text: string): LabMetrics {
  const empty: LabMetrics = { lcpMs: null, ttfbMs: null, cls: null, insights: [] };
  const start = text.indexOf("## insight set id:");
  if (start < 0) return empty;
  // One insight set per navigation in the trace, plus one (NO_NAVIGATION, no load metrics) for
  // whatever came before it. The load we asked for is the set that measured a navigation.
  const sets = text.slice(start).split(/\n## Details on/)[0].split(/\n(?=## insight set id:)/).filter((s) => !/^URL: about:blank/m.test(s));
  const set = sets.find((s) => /- LCP: /.test(s)) ?? sets.find((s) => /insight set id: NAVIGATION/.test(s)) ?? sets[0];
  if (!set) return empty;
  const lab = set.split("Metrics (field")[0];
  const num = (re: RegExp) => {
    const m = re.exec(lab);
    return m ? Number(m[1].replace(/,/g, "")) : null;
  };
  const insights: LabInsight[] = [];
  for (const m of set.matchAll(/- insight name: (\S+)\s*\n\s*description: ([^\n]+)/g)) insights.push({ name: m[1], title: insightTitle(m[1]), description: stripLinks(m[2]) });
  // The trace prints a NON-BREAKING space before some "ms" and a plain one before others; \s takes both.
  return { lcpMs: num(/- LCP: ([\d,.]+)\s*ms/), ttfbMs: num(/- TTFB: ([\d,.]+)\s*ms/), cls: num(/- CLS: ([\d.]+)/), insights };
}

export function parseConsole(text: string): ConsoleSummary {
  const errors = [...text.matchAll(/^msgid=\d+ \[error\] (.*?)(?: \(\d+ args?\))?$/gm)].map((m) => m[1].trim());
  return { errors: errors.length, samples: [...new Set(errors)].slice(0, 5).map((s) => s.slice(0, 300)) };
}

export function parseNetwork(text: string): RequestSummary {
  const rows = [...text.matchAll(/^reqid=\d+ \S+ (\S+) \[([^\]]+)\]/gm)];
  const total = Number(/of (\d+)/.exec(text)?.[1] ?? rows.length);
  const failed = rows
    .filter(([, , status]) => (/^\d+$/.test(status) ? Number(status) >= 400 : /fail|ERR_/i.test(status)))
    .map(([, url, status]) => ({ url: url.slice(0, 500), status }));
  return { total, failed: failed.slice(0, 20) };
}

/** Runs inside the audited page. Must stay self-contained: it is sent as source text. */
export const INSPECT_SCRIPT = `() => {
  const norm = (s) => (s || "").replace(/\\s+/g, " ").trim();
  const body = document.body ? document.body.cloneNode(true) : null;
  if (body) body.querySelectorAll("script, style, nav, header, footer, noscript").forEach((e) => e.remove());
  const text = norm(body ? body.textContent : "");
  const kind = (e) => {
    const path = e.name.split("?")[0].toLowerCase();
    if (e.initiatorType === "navigation") return "Page";
    if (/\\.(png|jpe?g|gif|webp|avif|svg|ico)$/.test(path) || e.initiatorType === "img") return "Images";
    if (/\\.(woff2?|ttf|otf|eot)$/.test(path)) return "Fonts";
    if (/\\.css$/.test(path)) return "Styles";
    if (/\\.m?js$/.test(path) || e.initiatorType === "script") return "Scripts";
    return "Other";
  };
  const entries = performance.getEntriesByType("navigation").concat(performance.getEntriesByType("resource"));
  const files = entries.map((e) => ({ url: e.name.slice(0, 300), type: kind(e), bytes: e.transferSize || e.encodedBodySize || 0 }));
  const types = {};
  for (const f of files) {
    const t = (types[f.type] = types[f.type] || { type: f.type, requests: 0, bytes: 0 });
    t.requests++;
    t.bytes += f.bytes;
  }
  const images = Array.from(document.images);
  return {
    rendered: {
      title: norm(document.title).slice(0, 300),
      h1: Array.from(document.querySelectorAll("h1")).slice(0, 5).map((e) => norm(e.textContent).slice(0, 200)),
      h2: document.querySelectorAll("h2").length,
      words: text ? text.split(" ").length : 0,
      links: document.querySelectorAll("a[href]").length,
      images: images.length,
      imagesNoAlt: images.filter((i) => !i.hasAttribute("alt")).length,
    },
    weight: {
      requests: files.length,
      bytes: files.reduce((n, f) => n + f.bytes, 0),
      sized: files.filter((f) => f.bytes > 0).length,
      byType: Object.values(types).sort((a, b) => b.bytes - a.bytes),
      largest: files.filter((f) => f.bytes > 0).sort((a, b) => b.bytes - a.bytes).slice(0, 5),
    },
  };
}`;

/** evaluate_script answers with the value in a ```json fence. The page owns its own globals, so
 *  nothing here trusts a shape it did not check. */
export function parseInspect(text: string): { rendered: RenderedFacts; weight: PageWeight } | null {
  const m = /```json\s*\n([\s\S]*?)\n```/.exec(text);
  if (!m) return null;
  try {
    const v = JSON.parse(m[1]);
    const r = v?.rendered, w = v?.weight;
    if (!r || !w || typeof r.words !== "number" || !Array.isArray(r.h1) || !Array.isArray(w.byType) || !Array.isArray(w.largest)) return null;
    return { rendered: r, weight: w };
  } catch {
    return null;
  }
}

export function parseLighthouse(report: any): LighthouseSummary {
  const cat = report?.categories ?? {};
  const score = (k: string) => (typeof cat[k]?.score === "number" ? Math.round(cat[k].score * 100) : null);
  const failed: LighthouseFailure[] = [];
  const seen = new Set<string>();
  for (const [category, c] of Object.entries<any>(cat)) {
    for (const ref of c?.auditRefs ?? []) {
      const a = report?.audits?.[ref.id];
      if (!a || seen.has(ref.id) || typeof a.score !== "number" || a.score >= 0.9) continue;
      if (a.scoreDisplayMode === "informative" || a.scoreDisplayMode === "manual") continue;
      seen.add(ref.id);
      const nodes = (a.details?.items ?? [])
        .map((i: any) => i?.node?.snippet)
        .filter((s: unknown): s is string => typeof s === "string")
        .slice(0, 5)
        .map((s: string) => s.slice(0, 200));
      failed.push({ id: ref.id, category, title: String(a.title ?? ref.id), description: stripLinks(String(a.description ?? "")), nodes });
    }
  }
  return {
    scores: { accessibility: score("accessibility"), bestPractices: score("best-practices"), seo: score("seo"), agentic: score("agentic-browsing") },
    failed,
  };
}

/* ---------------------------------------------------------------- memory ---------------- */

/** Container memory as the OOM killer sees it (working set), cgroup v2 then v1. null outside a
 *  container — then there is no guard. */
export function containerMemoryMb(): { used: number; limit: number } | null {
  const read = (p: string) => {
    try {
      return readFileSync(p, "utf8").trim();
    } catch {
      return "";
    }
  };
  const field = (p: string, key: string) => Number(new RegExp(`^${key} (\\d+)`, "m").exec(read(p))?.[1] ?? 0);
  for (const [used, limit, stat, keys] of [
    ["/sys/fs/cgroup/memory.current", "/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory.stat", ["inactive_file", "slab_reclaimable"]],
    ["/sys/fs/cgroup/memory/memory.usage_in_bytes", "/sys/fs/cgroup/memory/memory.limit_in_bytes", "/sys/fs/cgroup/memory/memory.stat", ["total_inactive_file"]],
  ] as const) {
    const u = Number(read(used));
    const l = Number(read(limit));
    if (u > 0 && l > 0 && l < 2 ** 60) {
      const reclaimable = keys.reduce((n, k) => n + field(stat, k), 0);
      return { used: Math.max(0, u - reclaimable) / 1048576, limit: l / 1048576 };
    }
  }
  return null;
}

/* ---------------------------------------------------------------- the runner ------------ */

const PAGE_TIMEOUT_MS = 150_000;
const RUN_BUDGET_MS = 10 * 60_000;
const TOOL_TIMEOUT_MS = 70_000;
const NAVIGATE_TIMEOUT_MS = 60_000;
const SETTLE_MS = 3_000;
const MEMORY_HEADROOM_MB = 450;

const require = createRequire(import.meta.url);
function serverBin(): string {
  return path.join(path.dirname(require.resolve("chrome-devtools-mcp/package.json")), "out/Default/gen/src/bin/chrome-devtools-mcp.js");
}

export function serverArgs(proxyUrl: string): string[] {
  const chrome = process.env.PUPPETEER_EXECUTABLE_PATH || process.env.CHROME_PATH;
  return [
    serverBin(),
    "--headless",
    "--isolated",
    "--no-usage-statistics",
    "--no-performance-crux",
    // evaluate_script is ours alone (INSPECT_SCRIPT) — there is no model here to send another.
    "--javascriptEvaluation=true",
    "--fileNavigations=false",
    `--proxyServer=${proxyUrl}`,
    // Chrome skips the proxy for loopback unless told otherwise — which is the one case that matters.
    "--chromeArg=--proxy-bypass-list=<-loopback>",
    "--chromeArg=--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--chromeArg=--js-flags=--max-old-space-size=384",
    ...(process.platform === "linux" ? ["--chromeArg=--no-sandbox", "--chromeArg=--disable-dev-shm-usage", "--chromeArg=--disable-gpu"] : []),
    ...(chrome ? [`--executablePath=${chrome}`] : []),
  ];
}

const emptyPage = (url: string, error: string): PageLab => ({
  url, ok: false, error, lcpMs: null, ttfbMs: null, cls: null, insights: [], console: null, requests: null, lighthouse: null, screenshot: null,
});

class BrowserUnavailable extends Error {}

async function inspectPage(url: string, proxyUrl: string, workDir: string, desktop: boolean): Promise<PageLab> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: serverArgs(proxyUrl),
    // The MCP server gets what it needs to run Chrome and nothing else — no database URL, no keys.
    env: {
      ...Object.fromEntries(["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "SystemRoot", "LOCALAPPDATA", "APPDATA", "USERPROFILE", "ProgramFiles", "ProgramFiles(x86)", "PROGRAMFILES"].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []))),
      CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: "1",
      CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: "1",
    },
    stderr: "ignore",
  });
  const client = new Client({ name: "mencra-audit", version: "2" });
  let timer: NodeJS.Timeout | undefined;
  const out = emptyPage(url, "");
  const notes: string[] = [];

  const call = async (name: string, args: Record<string, unknown>) => {
    const r: any = await client.callTool({ name, arguments: args }, undefined, { timeout: TOOL_TIMEOUT_MS });
    const text = (r.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
    if (r.isError) throw new Error(text.replace(/^Error:\s*/, "").slice(0, 300));
    return text as string;
  };
  const part = async (what: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (e: any) {
      if (/Could not find (Google )?Chrome|Failed to launch|ENOENT.*chrom/i.test(e?.message ?? "")) throw new BrowserUnavailable(e.message);
      notes.push(`${what}: ${String(e?.message ?? e).slice(0, 160)}`);
    }
  };

  const work = async () => {
    await client.connect(transport);
    // A BLANK page first, so the site's first ever load happens inside the trace. Opening the site
    // here and reloading measured a warm cache: 0.6 s for a page that really took 4 s.
    let opened = "";
    try {
      opened = await call("new_page", { url: "about:blank" });
    } catch (e: any) {
      throw new BrowserUnavailable(e.message);
    }
    const pageId = Number(/^(\d+): .*\[selected\]/m.exec(opened)?.[1] ?? 1);

    let unreachable: string | null = null;
    await part("speed", async () => {
      await call("emulate", { pageId, viewport: "412x823x1.75,mobile,touch", networkConditions: "Slow 4G", cpuThrottlingRate: 4 });
      await call("performance_start_trace", { pageId, reload: false, autoStop: false });
      let raw = "";
      try {
        const nav = await call("navigate_page", { pageId, type: "url", url, timeout: NAVIGATE_TIMEOUT_MS });
        // A failed navigation is reported in the text, not as a tool error.
        unreachable = /^Unable to navigate[^:]*: (.*)$/m.exec(nav)?.[1] ?? null;
        // The largest element can still land just after the load event.
        if (!unreachable) await new Promise((r) => setTimeout(r, SETTLE_MS));
      } finally {
        raw = await call("performance_stop_trace", { pageId });
      }
      if (unreachable) return;
      const m = parseTrace(raw);
      Object.assign(out, m);
      if (m.lcpMs == null && m.cls == null) throw new Error("the trace returned no measurements");
    });
    if (unreachable) throw new Error(unreachable);
    await part("console", async () => {
      out.console = parseConsole(await call("list_console_messages", { pageId }));
    });
    await part("requests", async () => {
      out.requests = parseNetwork(await call("list_network_requests", { pageId, pageSize: 300 }));
    });
    await part("contents", async () => {
      const seen = parseInspect(await call("evaluate_script", { pageId, function: INSPECT_SCRIPT, waitForStableDom: false }));
      if (!seen) throw new Error("the page returned nothing readable");
      out.rendered = seen.rendered;
      out.weight = seen.weight;
    });
    await part("screenshot", async () => {
      const file = path.join(workDir, "shot.jpeg");
      await call("take_screenshot", { pageId, format: "jpeg", quality: 70, filePath: file });
      out.screenshot = (await sharp(await readFile(file)).resize({ width: 360 }).jpeg({ quality: 62 }).toBuffer()).toString("base64");
    });
    await part("lighthouse", async () => {
      await call("emulate", { pageId }); // clears throttling; Lighthouse applies its own
      await call("lighthouse_audit", { pageId, device: "mobile", mode: "navigation", outputDirPath: workDir });
      out.lighthouse = parseLighthouse(JSON.parse(await readFile(path.join(workDir, "report.json"), "utf8")));
    });
    if (desktop) {
      await part("desktop", async () => {
        const opened = await call("new_page", { url: "about:blank" });
        const id = Number(/^(\d+): .*\[selected\]/m.exec(opened)?.[1] ?? pageId);
        await call("emulate", { pageId: id, viewport: "1366x768x1" });
        await call("performance_start_trace", { pageId: id, reload: false, autoStop: false });
        let raw = "";
        try {
          await call("navigate_page", { pageId: id, type: "url", url, timeout: NAVIGATE_TIMEOUT_MS });
          await new Promise((r) => setTimeout(r, SETTLE_MS));
        } finally {
          raw = await call("performance_stop_trace", { pageId: id });
        }
        const m = parseTrace(raw);
        if (m.lcpMs == null && m.cls == null) throw new Error("the trace returned no measurements");
        out.desktop = { lcpMs: m.lcpMs, cls: m.cls };
      });
    }
  };

  try {
    await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`did not finish within ${PAGE_TIMEOUT_MS / 1000}s`)), PAGE_TIMEOUT_MS);
      }),
    ]);
  } catch (e: any) {
    if (e instanceof BrowserUnavailable) throw e;
    notes.push(String(e?.message ?? e).slice(0, 200));
  } finally {
    clearTimeout(timer);
    // Closing the client ends the server's stdin, and the server takes its Chrome with it.
    await client.close().catch(() => {});
  }
  out.ok = out.lcpMs != null || out.cls != null || out.lighthouse != null;
  out.error = notes.length ? notes.join(" · ") : out.ok ? null : "Nothing could be measured on this page";
  return out;
}

/** Measure a SHORT list of pages (home page first). Never throws: a browser that will not start
 *  or a page that will not load is data the report states in words. */
export async function runBrowserAudit(
  urls: string[],
  onPage?: (done: number, total: number, url: string) => void,
  policy: Policy = PUBLIC_ONLY,
): Promise<BrowserRun> {
  if (!urls.length) return { ran: false, skippedReason: null, pages: [] };
  const proxy = await startGuardProxy(policy);
  const pages: PageLab[] = [];
  const started = Date.now();
  let stop: string | null = null;
  try {
    for (const [i, url] of urls.entries()) {
      const mem = containerMemoryMb();
      if (!stop && Date.now() - started > RUN_BUDGET_MS) stop = `Not measured — the ${RUN_BUDGET_MS / 60_000}-minute browser budget was used up by the pages before it`;
      if (!stop && mem && mem.limit - mem.used < MEMORY_HEADROOM_MB) stop = `Not measured — only ${Math.round(mem.limit - mem.used)} MB of server memory was free and the browser needs about ${MEMORY_HEADROOM_MB} MB`;
      if (stop) {
        pages.push(emptyPage(url, stop));
      } else {
        const workDir = await mkdtemp(path.join(os.tmpdir(), "audit-"));
        try {
          pages.push(await inspectPage(url, proxy.url, workDir, i === 0));
        } catch (e: any) {
          if (e instanceof BrowserUnavailable) {
            return { ran: false, skippedReason: `The browser tests could not run — Chrome did not start on this server (${e.message.slice(0, 200)}).`, pages: [] };
          }
          pages.push(emptyPage(url, `Not measured — ${String(e?.message ?? e).slice(0, 200)}`));
        } finally {
          await rm(workDir, { recursive: true, force: true }).catch(() => {});
        }
      }
      onPage?.(i + 1, urls.length, url);
    }
  } finally {
    await proxy.close();
  }
  if (!pages.some((p) => p.ok)) return { ran: false, skippedReason: `The browser tests measured no page: ${pages[0]?.error ?? "unknown reason"}.`, pages };
  return { ran: true, skippedReason: null, pages };
}

/* ---------------------------------------------------------------- findings -------------- */

const LCP_GOOD_MS = 2500;
const CLS_GOOD = 0.1;
const TTFB_GOOD_MS = 800;

/** Browser measurements as catalogue findings (ids and categories live in checks.ts). */
export function issuesFromLab(pages: PageLab[]) {
  const make = (id: string, severity: "block" | "warn" | "info", hit: PageLab[], what: (n: number) => string, fix: string) =>
    hit.length ? [{ id, severity, what: what(hit.length), fix, pages: hit.map((p) => p.url), count: hit.length }] : [];
  const s = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return [
    ...make("slow-lcp", "warn", pages.filter((p) => p.lcpMs != null && p.lcpMs > LCP_GOOD_MS),
      (n) => `${s(n, "tested page takes more than 2.5s to show its", "tested pages take more than 2.5s to show their")} main content on a phone`,
      "Open the page in the Speed tab to see what held it up. Usually a large hero image, render-blocking files or a slow server."),
    ...make("layout-shift", "warn", pages.filter((p) => p.cls != null && p.cls > CLS_GOOD),
      (n) => `Content jumps around while loading on ${s(n, "tested page", "tested pages")}`,
      "Give every image, video and ad slot a fixed width and height so space is reserved before it arrives."),
    ...make("slow-server", "warn", pages.filter((p) => p.ttfbMs != null && p.ttfbMs > TTFB_GOOD_MS),
      (n) => `The server takes over 0.8s to answer on ${s(n, "tested page", "tested pages")}`,
      "Turn on page caching with your host or CMS, or move to faster hosting."),
    ...make("console-errors", "info", pages.filter((p) => (p.console?.errors ?? 0) > 0),
      (n) => `JavaScript errors appear in the browser on ${s(n, "tested page", "tested pages")}`,
      "Send the error text on the page's report to your developer. Errors often mean a button, form or tracker is not working."),
    ...make("failed-requests", "warn", pages.filter((p) => (p.requests?.failed.length ?? 0) > 0),
      (n) => `${s(n, "tested page asks", "tested pages ask")} for files that fail to load`,
      "Open the page's report for the failing addresses, then restore the files or remove the references."),
  ];
}
