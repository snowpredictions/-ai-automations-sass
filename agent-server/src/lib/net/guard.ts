/** The SSRF guard for everything that fetches a CUSTOMER-SUPPLIED address.
 *
 *  A tenant types their own website into Settings, and that string is then fetched from inside
 *  our network. Without this, "127.0.0.1", a cloud metadata address or a hostname that merely
 *  RESOLVES to a private one turns the audit into a way of reading our own insides.
 *
 *  The check is made on the RESOLVED address, at connect time (`guardedLookup`), not on the
 *  hostname beforehand — checking first and connecting second lets DNS answer differently the
 *  second time (rebinding). Redirects are followed by hand so each hop passes the same gate. */
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import zlib from "node:zlib";

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");

/** IPv6 is judged the other way round: only global unicast (2000::/3) is public, minus the
 *  ranges inside it that embed or tunnel an IPv4 address (6to4, Teredo) or are documentation. */
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const blockedV6 = new BlockList();
for (const [net, bits] of [["2001::", 32], ["2001:db8::", 32], ["2002::", 16]] as const) blockedV6.addSubnet(net, bits, "ipv6");

/** NAT64 (RFC 6052's well-known prefix): on an IPv6-only or DNS64 network every IPv4 site also
 *  answers as 64:ff9b::<its IPv4>. It is judged by the address inside, which is where the
 *  packet actually goes. */
const nat64 = new BlockList();
nat64.addSubnet("64:ff9b::", 96, "ipv6");

function embeddedIpv4(ip: string): string | null {
  const tail = /^64:ff9b::(.*)$/i.exec(ip)?.[1];
  if (tail === undefined) return null;
  if (tail.includes(".")) return tail;
  const groups = tail ? tail.split(":") : [];
  if (groups.length > 2) return null;
  const n = groups.reduce((acc, g) => acc * 0x10000 + parseInt(g, 16), 0);
  return [24, 16, 8, 0].map((shift) => Math.floor(n / 2 ** shift) % 256).join(".");
}

export function isPublicIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 6 && nat64.check(ip, "ipv6")) {
    const inner = embeddedIpv4(ip.toLowerCase());
    return !!inner && isIP(inner) === 4 && !blocked.check(inner, "ipv4");
  }
  if (family === 4) return !blocked.check(ip, "ipv4");
  if (family === 6) return globalV6.check(ip, "ipv6") && !blockedV6.check(ip, "ipv6");
  return false;
}

export class BlockedAddressError extends Error {
  code = "EBLOCKEDADDRESS";
  constructor(host: string) {
    super(`Refused to connect to ${host}: it is not a public internet address`);
  }
}

export const ALLOWED_PORTS = new Set([80, 443, 8080, 8443]);

export type Policy = { isAllowedIp: (ip: string) => boolean; isAllowedPort: (port: number) => boolean };
export const PUBLIC_ONLY: Policy = { isAllowedIp: isPublicIp, isAllowedPort: (p) => ALLOWED_PORTS.has(p) };

/** A `lookup` that only ever hands the socket an allowed address. */
export function guardedLookup(policy: Policy = PUBLIC_ONLY): LookupFunction {
  return ((hostname: string, options: any, callback: any) => {
    dns.lookup(hostname, { all: true, verbatim: false }, (err, addresses) => {
      if (err) return callback(err);
      // One private answer among public ones is how rebinding is staged — refuse the name.
      if (!addresses.length || addresses.some((a) => !policy.isAllowedIp(a.address))) return callback(new BlockedAddressError(hostname));
      if (options?.all) return callback(null, addresses);
      callback(null, addresses[0].address, addresses[0].family);
    });
  }) as LookupFunction;
}

/** Throws unless the URL is http(s), on an allowed port, and not a literal private IP.
 *  (Literal IPs never go through `lookup`, so they have to be judged here.) */
export function assertAllowedUrl(url: URL, policy: Policy = PUBLIC_ONLY): void {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new BlockedAddressError(url.protocol);
  const port = Number(url.port) || (url.protocol === "https:" ? 443 : 80);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!policy.isAllowedPort(port)) throw new BlockedAddressError(`${host}:${port}`);
  if (isIP(host) && !policy.isAllowedIp(host)) throw new BlockedAddressError(host);
}

const MAX_REDIRECTS = 8;
const MAX_BODY_BYTES = 5 * 1024 * 1024;

type SafeInit = { method?: string; headers?: Record<string, string>; signal?: AbortSignal; redirect?: "follow" | "manual" };

function once(url: URL, init: SafeInit, policy: Policy): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  assertAllowedUrl(url, policy);
  return new Promise((resolve, reject) => {
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.request(
      url,
      { method: init.method ?? "GET", headers: { "Accept-Encoding": "gzip, deflate, br", ...init.headers }, lookup: guardedLookup(policy), signal: init.signal, agent: false },
      (res) => {
        const encoding = String(res.headers["content-encoding"] ?? "").toLowerCase();
        const stream =
          encoding === "gzip" ? res.pipe(zlib.createGunzip()) : encoding === "br" ? res.pipe(zlib.createBrotliDecompress()) : encoding === "deflate" ? res.pipe(zlib.createInflate()) : res;
        const chunks: Buffer[] = [];
        let size = 0;
        const done = () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) });
        stream.on("data", (c: Buffer) => {
          chunks.push(c);
          size += c.length;
          // A page past this is truncated, not rejected: the checks still have plenty to read.
          if (size >= MAX_BODY_BYTES) {
            done();
            req.destroy();
          }
        });
        stream.on("end", done);
        // A HEAD answer can name an encoding and carry no body to decode.
        stream.on("error", (e) => (init.method === "HEAD" || size === 0 ? done() : reject(e)));
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/** `fetch`, restricted to public addresses. Returns a real Response (with `url` set to where the
 *  redirects landed), so it drops into every place that takes a `typeof fetch`. */
export function makeSafeFetch(policy: Policy = PUBLIC_ONLY): typeof fetch {
  return (async (input: any, init: SafeInit = {}) => {
    let url = new URL(typeof input === "string" ? input : (input.url ?? String(input)));
    for (let hop = 0; ; hop++) {
      const r = await once(url, init, policy);
      const location = r.headers.location;
      if (init.redirect !== "manual" && location && r.status >= 300 && r.status < 400) {
        if (hop >= MAX_REDIRECTS) throw new Error("Too many redirects");
        url = new URL(location, url);
        continue;
      }
      const headers = new Headers();
      for (const [k, v] of Object.entries(r.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
      const empty = init.method === "HEAD" || [101, 204, 205, 304].includes(r.status);
      const status = r.status >= 200 && r.status <= 599 ? r.status : 502;
      const res = new Response(empty ? null : new Uint8Array(r.body), { status, headers });
      Object.defineProperty(res, "url", { value: url.toString() });
      return res;
    }
  }) as typeof fetch;
}

export const safeFetch = makeSafeFetch();
