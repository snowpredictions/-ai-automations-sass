/** The whole AuditAgent against a real public site, with the database replaced by memory.
 *  Usage: npx tsx scripts/audit-e2e.mts <origin> <out.json> [extra paths...] */
import { writeFileSync } from "node:fs";
process.env.DATABASE_URL ??= "postgres://x:y@localhost:5432/z";
process.env.SUPABASE_URL ??= "http://localhost:1";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "x";

const [origin = "https://books.toscrape.com", out = "audit-e2e.json", ...paths] = process.argv.slice(2);
const { supabase } = await import("../src/supabase.js");
const { AuditAgent } = await import("../src/agents/audit.js");

let row: any = null;
const shots: any[] = [];
const phases: string[] = [];
(supabase as any).from = (table: string) => {
  let op = "select";
  const q: any = new Proxy({}, {
    get(_t, key: string) {
      if (key === "then") {
        const data = table === "site_pages" ? paths.map((p) => ({ url: origin + p })) : table === "site_audits" && op === "insert" ? { id: "11111111-1111-1111-1111-111111111111" } : table === "tenants" ? { website_url: origin } : table === "site_audits" ? (op === "select" ? [] : null) : null;
        return (ok: any) => ok({ data: table === "site_audits" && op === "select" ? null : data, error: null });
      }
      return (arg: any) => {
        if (key === "insert") { op = "insert"; if (table === "site_audits") row = arg; if (table === "site_audit_shots") shots.push(...arg); }
        if (key === "update") { op = "update"; if (table === "site_audits") row = { ...row, ...arg }; }
        if (key === "delete") op = "delete";
        return q;
      };
    },
  });
  return q;
};

const ctx: any = {
  onProgress: (p: any) => { if (phases[phases.length - 1] !== p.phase) phases.push(p.phase); },
  data: () => {}, progress: () => {}, log: (m: string, level = "info") => console.log(`[${level}] ${m}`),
};
const t = Date.now();
const result: any = await new AuditAgent().run({ data: { tenantId: "t", pages: 8 } } as any, ctx);
console.log("phases:", phases.join(" > "));
console.log(`took ${Math.round((Date.now() - t) / 1000)}s, score ${result.score}, pages ${result.pagesChecked}, screenshots ${shots.length}`);
console.log(row.issues.map((i: any) => `${i.severity} ${i.id} (${i.count})`).join("\n"));
console.log("links", row.run.links.checked, "of", row.run.links.found, "broken", row.run.links.broken.length);
console.log("lab", row.run.lab.map((p: any) => `${p.url} lcp=${p.lcpMs} ttfb=${p.ttfbMs} ok=${p.ok} ${p.error ?? ""}`).join("\n    "));
console.log("skipped", row.run.skipped);
writeFileSync(out, JSON.stringify({ row, shots }));
process.exit(0);
