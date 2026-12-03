/** What only a second round of requests can prove: links and images that lead nowhere, whether
 *  the plain http:// address is sent on to https://, and whether pages travel compressed.
 *  Same manners as fetchSite.ts (one request at a time, a gap, a timeout) and capped, with the
 *  cap reported — "checked 200 of 640" is never allowed to read as "all links work". */
import { AUDIT_UA, type Fetcher } from "./fetchSite.js";
import type { AuditIssue, PageFacts, SiteContext } from "./checks.js";
import { safeFetch } from "../net/guard.js";

export type BrokenTarget = { url: string; kind: "internal" | "external" | "image"; status: string; from: string[] };
export type LinkRun = { checked: number; found: number; broken: BrokenTarget[]; issues: AuditIssue[]; skipped: string[] };

const CAPS = { internal: 200, external: 100, image: 120 } as const;
const GAP_MS = 200;
const TIMEOUT_MS = 10_000;
const BUDGET_MS = 4 * 60_000;
const DNS_ERROR = /ENOTFOUND|EAI_AGAIN|getaddrinfo/i;

/** The verdict on one address, or null when it is fine OR cannot honestly be called broken:
 *  401/403/429 and timeouts are usually a server refusing robots, not a dead link. */
async function probe(url: string, fetchImpl: Fetcher): Promise<string | null> {
  const request = (method: string) => fetchImpl(url, { method, headers: { "User-Agent": AUDIT_UA }, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
  try {
    let res = await request("HEAD");
    // Plenty of servers answer HEAD wrongly; only a GET is allowed to condemn a link.
    if (res.status >= 400) res = await request("GET");
    return res.status === 404 || res.status === 410 || res.status >= 500 ? String(res.status) : null;
  } catch (e: any) {
    return DNS_ERROR.test(`${e?.code ?? ""} ${e?.message ?? ""} ${e?.cause?.message ?? ""}`) ? "domain not found" : null;
  }
}

function keyOf(raw: string, base: string): URL | null {
  if (!raw || raw.startsWith("#") || /^(mailto|tel|sms|javascript|data|blob|ftp|file):/i.test(raw)) return null;
  try {
    const u = new URL(raw, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    return u;
  } catch {
    return null;
  }
}

export async function checkLinks(
  facts: PageFacts[],
  site: SiteContext,
  onProgress: (done: number, total: number) => void = () => {},
  fetchImpl: Fetcher = safeFetch,
  gapMs = GAP_MS,
): Promise<LinkRun> {
  const targets = new Map<string, { kind: BrokenTarget["kind"]; from: Set<string> }>();
  const add = (raw: string, page: PageFacts["page"], image: boolean) => {
    const u = keyOf(raw, page.finalUrl ?? page.url);
    if (!u) return;
    const url = u.toString();
    const kind = image ? "image" : u.origin.toLowerCase() === site.origin.toLowerCase() ? "internal" : "external";
    const t = targets.get(url) ?? { kind, from: new Set<string>() };
    t.from.add(page.url);
    targets.set(url, t);
  };
  for (const f of facts.filter((f) => f.readable)) {
    for (const a of f.anchors) add(a.href, f.page, false);
    for (const src of f.images) add(src, f.page, true);
  }

  // Pages the crawl already fetched are not asked for twice.
  const known = new Map(facts.map((f) => [f.page.url.replace(/\/$/, ""), f.page.status]));
  const used = { internal: 0, external: 0, image: 0 };
  const queue = [...targets].filter(([url, t]) => known.has(url.replace(/\/$/, "")) || used[t.kind]++ < CAPS[t.kind]);

  const broken: BrokenTarget[] = [];
  const started = Date.now();
  let checked = 0;
  for (const [url, t] of queue) {
    if (Date.now() - started > BUDGET_MS) break;
    const seen = known.get(url.replace(/\/$/, ""));
    let status: string | null;
    if (seen !== undefined) status = seen !== null && (seen === 404 || seen === 410 || seen >= 500) ? String(seen) : null;
    else {
      status = await probe(url, fetchImpl);
      if (gapMs) await new Promise((r) => setTimeout(r, gapMs));
    }
    if (status) broken.push({ url, kind: t.kind, status, from: [...t.from].slice(0, 20) });
    onProgress(++checked, queue.length);
  }

  const issues: AuditIssue[] = [];
  const finding = (kind: BrokenTarget["kind"], id: string, severity: "warn" | "info", noun: [string, string], fix: string) => {
    const hit = broken.filter((b) => b.kind === kind);
    if (!hit.length) return;
    const from = [...new Set(hit.flatMap((b) => b.from))];
    issues.push({ id, severity, what: `${hit.length} ${hit.length === 1 ? noun[0] : noun[1]}`, fix, pages: from.slice(0, 100), count: from.length });
  };
  finding("internal", "broken-internal-link", "warn", ["link to your own site is broken", "links to your own site are broken"], "Open the Broken links list, then fix each address or redirect it to the page that replaced it.");
  finding("external", "broken-external-link", "info", ["link to another website is broken", "links to other websites are broken"], "Update or remove these links. A visitor who hits a dead page tends to blame yours.");
  finding("image", "broken-image", "warn", ["image does not load", "images do not load"], "Upload the missing files again or remove the image tags.");

  // The two things asked of the home page itself.
  if (site.origin.startsWith("https://")) {
    const plain = site.origin.replace(/^https:/, "http:") + "/";
    try {
      const res = await fetchImpl(plain, { headers: { "User-Agent": AUDIT_UA }, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.ok && res.url.startsWith("http://"))
        issues.push({ id: "no-https-redirect", severity: "warn", what: "The http:// address of your site does not redirect to https://", fix: "Add a permanent (301) redirect from http:// to https:// at your host or CDN.", pages: [plain], count: 1 });
    } catch {
      /* port 80 closed is not a fault */
    }
  }
  try {
    const res = await fetchImpl(site.origin + "/", { headers: { "User-Agent": AUDIT_UA, "Accept-Encoding": "gzip, deflate, br" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = await res.text();
    if (res.ok && body.length > 5000 && !res.headers.get("content-encoding"))
      issues.push({ id: "no-compression", severity: "warn", what: "Pages are sent without compression", fix: "Turn on gzip or Brotli at your host or CDN. Text files usually shrink by two thirds or more.", pages: [site.origin + "/"], count: 1 });
  } catch {
    /* an unreachable home page is already a finding */
  }

  const skipped: string[] = [];
  if (checked < targets.size) skipped.push(`Checked ${checked} of ${targets.size} links and images found; the rest were past this run's limit.`);
  return { checked, found: targets.size, broken, issues, skipped };
}
