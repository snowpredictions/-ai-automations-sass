import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { isPublicIp, makeSafeFetch, safeFetch, PUBLIC_ONLY } from "./guard.js";
import { startGuardProxy } from "./proxy.js";

test("private, loopback, link-local and mapped addresses are not public", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "2002:7f00:1::", "not-an-ip"]) {
    assert.equal(isPublicIp(ip), false, ip);
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:4700:4700::1111"]) assert.equal(isPublicIp(ip), true, ip);
});

test("safeFetch refuses private targets, by literal and by name", async () => {
  for (const url of ["http://127.0.0.1/", "http://[::1]/", "http://169.254.169.254/latest/meta-data/", "http://localhost/", "http://2130706433/", "file:///etc/passwd", "http://example.com:6379/"]) {
    await assert.rejects(safeFetch(url), /not a public internet address/, url);
  }
});

async function listen(handler: http.RequestListener) {
  const s = http.createServer(handler);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  return { port: (s.address() as AddressInfo).port, close: () => s.close() };
}

test("a redirect into a refused port is refused on the second hop", async () => {
  const s = await listen((_q, res) => res.writeHead(302, { location: "http://127.0.0.1:9/secret" }).end());
  const only = makeSafeFetch({ isAllowedIp: () => true, isAllowedPort: (p) => p === s.port });
  await assert.rejects(only(`http://127.0.0.1:${s.port}/`), /not a public internet address/);
  s.close();
});

test("safeFetch returns status, body and the landing url", async () => {
  const s = await listen((q, res) => (q.url === "/a" ? res.writeHead(301, { location: "/b" }).end() : res.writeHead(200, { "content-type": "text/html" }).end("<p>hi</p>")));
  const open = makeSafeFetch({ isAllowedIp: () => true, isAllowedPort: () => true });
  const r = await open(`http://127.0.0.1:${s.port}/a`);
  assert.equal(r.status, 200);
  assert.equal(r.url, `http://127.0.0.1:${s.port}/b`);
  assert.equal(await r.text(), "<p>hi</p>");
  s.close();
});

test("the browser proxy refuses a private destination", async () => {
  const proxy = await startGuardProxy(PUBLIC_ONLY);
  const { port } = new URL(proxy.url);
  const status = await new Promise<number>((resolve, reject) => {
    http.get({ host: "127.0.0.1", port: Number(port), path: "http://127.0.0.1/admin" }, (r) => resolve(r.statusCode ?? 0)).on("error", reject);
  });
  assert.equal(status, 403);
  await proxy.close();
});

test("a NAT64 address is as public as the IPv4 inside it", () => {
  assert.equal(isPublicIp("64:ff9b::23d3:7a6d"), true); // 35.211.122.109, seen live
  assert.equal(isPublicIp("64:ff9b::7f00:1"), false); // 127.0.0.1
  assert.equal(isPublicIp("64:ff9b::a9fe:a9fe"), false); // 169.254.169.254
  assert.equal(isPublicIp("64:ff9b::10.0.0.1"), false);
  assert.equal(isPublicIp("64:ff9b::1"), false); // 0.0.0.1
});
