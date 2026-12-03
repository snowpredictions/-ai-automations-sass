/** A local forward proxy that is the ONLY way out for the audit's Chrome.
 *
 *  A browser follows redirects, loads subresources and runs the page's own scripts — none of
 *  which a check on the first URL can see (DevTools MCP's own `--blockedUrlPattern` says it is
 *  "not enforced on redirects or subresources"). So every connection Chrome makes is routed
 *  here, and each one passes the same guard as the crawler: resolved address public, port
 *  allowed. Listens on 127.0.0.1 only. */
import http from "node:http";
import net from "node:net";
import { assertAllowedUrl, guardedLookup, PUBLIC_ONLY, type Policy } from "./guard.js";

export type GuardProxy = { url: string; close: () => Promise<void> };

export async function startGuardProxy(policy: Policy = PUBLIC_ONLY): Promise<GuardProxy> {
  const sockets = new Set<net.Socket>();

  const server = http.createServer((req, res) => {
    // Plain http: the request line carries the absolute URL.
    let url: URL;
    try {
      url = new URL(req.url ?? "");
      if (url.protocol !== "http:") throw new Error("not http");
      assertAllowedUrl(url, policy);
    } catch {
      res.writeHead(403).end("blocked");
      return;
    }
    const headers = { ...req.headers };
    delete headers["proxy-connection"];
    const upstream = http.request(url, { method: req.method, headers, lookup: guardedLookup(policy), agent: false }, (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    });
    upstream.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(403).end("blocked")));
    req.pipe(upstream);
  });

  // https (and wss): Chrome asks for a tunnel.
  server.on("connect", (req, client: net.Socket, head) => {
    client.on("error", () => client.destroy());
    const refuse = () => client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    let url: URL;
    try {
      url = new URL(`https://${req.url}`);
      assertAllowedUrl(url, policy);
    } catch {
      return refuse();
    }
    const upstream = net.connect({ host: url.hostname.replace(/^\[|\]$/g, ""), port: Number(url.port) || 443, lookup: guardedLookup(policy) });
    let open = false;
    upstream.once("connect", () => {
      open = true;
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("error", () => (open ? client.destroy() : refuse()));
    client.on("close", () => upstream.destroy());
    sockets.add(upstream);
    upstream.on("close", () => sockets.delete(upstream));
  });

  server.on("connection", (s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as net.AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}
