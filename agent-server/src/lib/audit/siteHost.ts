/** One website, one address. A site reachable as wca.com, www.wca.com, http and https lives at
 *  whichever of those its home page ends up on. The audit works there, treats the other
 *  spellings as the SAME site, and reports the mismatch once — as the one thing to fix — instead
 *  of as a redirect on every page (seen live: 200 of 200 pages, because the address on file and
 *  the sitemap had no "www" and the server sends everyone to "www"). */
import { safeFetch } from "../net/guard.js";
import type { AuditIssue, PageFacts, SiteContext } from "./checks.js";
import { AUDIT_UA, type Fetcher } from "./fetchSite.js";

const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");

/** Where the home page really is. Only a move between spellings of the SAME site is followed; a
 *  redirect to another domain is the site's finding, not a new thing to audit. */
export async function resolveOrigin(origin: string, fetchImpl: Fetcher = safeFetch): Promise<string> {
  try {
    const res = await fetchImpl(origin + "/", { headers: { "User-Agent": AUDIT_UA }, redirect: "follow", signal: AbortSignal.timeout(15_000) });
    await res.body?.cancel().catch(() => {});
    if (!res.ok || !res.url) return origin;
    const landed = new URL(res.url);
    const asked = new URL(origin);
    return bare(landed.host) === bare(asked.host) ? landed.origin : origin;
  } catch {
    return origin;
  }
}

/** The same address written under another spelling of this site, moved to the real one; null when
 *  it already is the real one, or belongs to somebody else. */
export function rehost(url: string, origin: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const real = new URL(origin);
  if (!/^https?:$/.test(u.protocol) || u.origin === real.origin || bare(u.host) !== bare(real.host)) return null;
  return real.origin + u.pathname + u.search + u.hash;
}

const hostOf = (url: string) => new URL(url).origin;

/** Rewrites the sitemap's and the pages' own links to the real address, and returns one finding
 *  for each place that was writing it the other way. */
export function adoptOrigin(site: SiteContext, facts: PageFacts[], origin: string): AuditIssue[] {
  const issues: AuditIssue[] = [];

  if (site.sitemapUrls) {
    const wrong = site.sitemapUrls.filter((u) => rehost(u, origin));
    if (wrong.length) {
      const other = hostOf(wrong[0]);
      issues.push({
        id: "sitemap-wrong-host",
        severity: "warn",
        what: `Your sitemap lists ${wrong.length} ${wrong.length === 1 ? "address" : "addresses"} on ${other}, but your site lives on ${origin}`,
        fix: `Change the sitemap so every address starts with ${origin} (in most site builders this is the "site URL" setting), and put the same address in MenCra's website setting. Right now each of these addresses makes Google take a redirect first.`,
        pages: [site.sitemapUrl ?? origin + "/sitemap.xml"],
        count: 1,
      });
      site.sitemapUrls = site.sitemapUrls.map((u) => rehost(u, origin) ?? u);
    }
  }

  const linking: string[] = [];
  const claiming: string[] = [];
  let example = "";
  for (const f of facts) {
    if (!f.readable) continue;
    const base = f.page.finalUrl ?? f.page.url;
    let hit = false;
    for (const a of f.anchors) {
      if (!/^(https?:)?\/\//i.test(a.href)) continue;
      let abs: string;
      try {
        abs = new URL(a.href, base).toString();
      } catch {
        continue;
      }
      const moved = rehost(abs, origin);
      if (!moved) continue;
      example ||= abs;
      a.href = moved;
      hit = true;
    }
    if (hit) linking.push(f.page.url);
    if (f.canonicals.some((c) => rehost(c, origin))) claiming.push(f.page.url);
  }
  if (linking.length) {
    issues.push({
      id: "links-wrong-host",
      severity: "warn",
      what: `${linking.length} ${linking.length === 1 ? "page links" : "pages link"} to ${hostOf(example)}, which only redirects to ${origin}`,
      fix: `Change those links so they start with ${origin}. For example: ${example}`,
      pages: linking.slice(0, 100),
      count: linking.length,
    });
  }
  if (claiming.length) {
    issues.push({
      id: "canonical-wrong-host",
      severity: "warn",
      what: `${claiming.length} ${claiming.length === 1 ? "page names" : "pages name"} an address that redirects as the real one (canonical tag)`,
      fix: `Make each canonical tag start with ${origin}, the address your pages are really served from.`,
      pages: claiming.slice(0, 100),
      count: claiming.length,
    });
  }
  return issues;
}
