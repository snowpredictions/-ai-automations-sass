/** Runs the real browser engine once. Usage: npx tsx scripts/audit-smoke.mts https://site | --local */
import http from "node:http";
import { runBrowserAudit, issuesFromLab } from "../src/lib/audit/devtools.js";

const arg = process.argv[2] ?? "https://example.com";
let url = arg, server: http.Server | undefined, policy;
if (arg === "--local") {
  server = http.createServer((q, res) => {
    if (q.url === "/missing.js") return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html lang="en"><head><title>T</title></head><body><h1>Local</h1><input><script src="/missing.js"></script><script>console.error("boom happened")</script><img src="http://169.254.169.254/x.png"></body></html>`);
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as any).port;
  url = `http://127.0.0.1:${port}/`;
  // Only this test server is let through; every other private address stays refused.
  policy = { isAllowedIp: (ip: string) => ip === "127.0.0.1", isAllowedPort: (p: number) => p === port };
}
const t = Date.now();
const run = await runBrowserAudit([url], undefined, policy);
console.log(JSON.stringify({ ...run, pages: run.pages.map((p) => ({ ...p, screenshot: p.screenshot?.length ?? null, lighthouse: p.lighthouse && { ...p.lighthouse, failed: p.lighthouse.failed.map((f) => f.id) }, insights: p.insights.map((i) => i.name) })) }, null, 1));
console.log(issuesFromLab(run.pages).map((i) => i.id), `${Date.now() - t}ms`);
server?.close();
