/** Run: cd agent-server && npx tsx --test src/lib/leads/topup.test.ts
 *
 *  "I ask for 10 leads and get 2 or 3": the finder searched once and the quality gates (rightly) dropped most of what it found. The fix is
 *  to ask for the NEXT page and run the same pipeline on what has not been seen. No network and no database here. */
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ||= "postgres://unit-test/none";
process.env.SUPABASE_URL ||= "http://unit-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "unit-test";

const { maxRounds, shouldTopUp, newSeen, markSeen, pickNew, mergeResults, shortfallNote, TOPUP_BUDGET_MS } = await import("./topup.js");
const { serperSearch, webSearch } = await import("./sources.js");
type Candidate = import("./sources.js").Candidate;

const cand = (name: string, website: string | null = null, phone: string | null = null): Candidate => ({
  name, website, domain: website ? new URL(website).hostname.replace(/^www\./, "") : null, phone, address: null, categories: [], source: "web", sourceRef: null, attribution: null,
}) as unknown as Candidate;
const known = () => ({ domains: new Set<string>(), phones: new Set<string>(), names: new Set<string>() });

test("maxRounds: default 3, 1 turns it off, silly values are clamped", () => {
  assert.equal(maxRounds({}), 3);
  assert.equal(maxRounds({ LEADS_TOPUP_ROUNDS: "1" }), 1);
  assert.equal(maxRounds({ LEADS_TOPUP_ROUNDS: "9" }), 5);
  assert.equal(maxRounds({ LEADS_TOPUP_ROUNDS: "0" }), 3);
  assert.equal(maxRounds({ LEADS_TOPUP_ROUNDS: "abc" }), 3);
});

test("shouldTopUp: only while short, within the rounds and the time, and while pages still bring new businesses", () => {
  const base = { found: 3, target: 10, round: 1, rounds: 3, elapsedMs: 1000, lastRoundNew: 40 };
  assert.equal(shouldTopUp(base), true);
  assert.equal(shouldTopUp({ ...base, found: 10 }), false, "target met");
  assert.equal(shouldTopUp({ ...base, round: 3 }), false, "rounds used up");
  assert.equal(shouldTopUp({ ...base, rounds: 1 }), false, "top-up switched off");
  assert.equal(shouldTopUp({ ...base, elapsedMs: TOPUP_BUDGET_MS }), false, "out of time");
  assert.equal(shouldTopUp({ ...base, lastRoundNew: 0 }), false, "the last page had nothing new: stop spending quota");
});

test("pickNew: drops what an earlier round saw and what is already in the tenant's leads, counts both", () => {
  const seen = newSeen();
  markSeen(seen, [cand("Acme Steel", "https://acme.com")]); // round 1 saw it
  const k = known();
  k.domains.add("oldclient.com");
  k.phones.add("5551234567");
  k.names.add("gulf traders");
  const page2 = [
    cand("Acme Steel Co", "https://www.acme.com"), // same domain as round 1
    cand("Old Client", "https://oldclient.com"),   // already a lead (domain)
    cand("Phone Only", null, "+1 (555) 123-4567"), // already a lead (phone)
    cand("Gulf Traders LLC"),                      // already a lead (name)
    cand("Brand New", "https://brandnew.io"),
    cand("Brand New Again", "https://brandnew.io"), // twice on the same page
  ];
  const r = pickNew(page2, seen, k);
  assert.deepEqual(r.fresh.map((c) => c.name), ["Brand New"]);
  assert.equal(r.alreadyKnown, 3);
  assert.equal(r.repeats, 2);
  // and a third page returning the same business gives nothing
  assert.equal(pickNew([cand("Brand New", "https://brandnew.io")], seen, k).fresh.length, 0);
});

test("mergeResults: leads and drops are kept in order, the counters add up", () => {
  const region = { note: "r" } as any;
  const a = { leads: [{ name: "A" }], dropped: [{ name: "x", domain: null, stage: "unfit", reason: "r" }], stats: { considered: 5, researched: 3, qualified: 2, drafted: 1 }, region } as any;
  const b = { leads: [{ name: "B" }, { name: "C" }], dropped: [{ name: "y", domain: null, stage: "research", reason: "r" }], stats: { considered: 4, researched: 4, qualified: 3, drafted: 2 }, region: { note: "other" } } as any;
  const m = mergeResults(a, b);
  assert.deepEqual(m.leads.map((l: any) => l.name), ["A", "B", "C"]);
  assert.equal(m.dropped.length, 2);
  assert.deepEqual(m.stats, { considered: 9, researched: 7, qualified: 5, drafted: 3 });
  assert.equal(m.region.note, "r");
});

test("shortfallNote: silent when the target was met, otherwise says how many and where they went (the 11 Nov run)", () => {
  assert.equal(shortfallNote({ target: 10, found: 10, considered: 50, rounds: 1, dropped: [] }), "");
  const dropped = [
    ...Array(48).fill({ stage: "duplicate" }), ...Array(21).fill({ stage: "unfit" }), ...Array(15).fill({ stage: "research" }), { stage: "qualify" },
  ];
  const t = shortfallNote({ target: 10, found: 7, considered: 92, rounds: 3, dropped });
  assert.match(t, /Found 7 of the 10 you asked for after looking at 92 businesses/);
  assert.match(t, /48 were already in your list/);
  assert.match(t, /21 did not look like buyers/);
  assert.match(t, /15 had no website we could read/);
  assert.match(t, /Searched 3 rounds/);
  assert.ok(t.indexOf("48 were") < t.indexOf("21 did"), "biggest reason first");
  // businesses removed before the pipeline count as "already in your list" too
  assert.match(shortfallNote({ target: 5, found: 1, considered: 12, rounds: 1, dropped: [], alreadyKnownEarly: 9 }), /9 were already in your list/);
});

test("serperSearch / webSearch: page 1 sends exactly what it always did; page 2 asks Serper for page 2 and does not reuse page 1's cache", async () => {
  process.env.SERPER_API_KEY = "unit-test-key";
  const bodies: any[] = [];
  const fake = (async (_url: any, init: any) => {
    bodies.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ places: [], organic: [] }), text: async () => "" } as any;
  }) as unknown as typeof fetch;
  const icp = { industry: "zz-unit-topup-widgets", geo: "Dubai", kind: "b2b", count: 10, searchTerms: ["zz-unit-topup-widgets in Dubai"], evidence: [] } as any;

  await serperSearch(icp, 20, fake);
  await serperSearch(icp, 20, fake, 2);
  assert.equal(bodies.length, 2, "page 2 is a separate request, not served from page 1's cache");
  assert.ok(!("page" in bodies[0]), "page 1 body unchanged");
  assert.equal(bodies[1].page, 2);

  bodies.length = 0;
  await webSearch(icp, 20, fake);
  await webSearch(icp, 20, fake, 3);
  const p1 = bodies.filter((b) => !("page" in b));
  const p3 = bodies.filter((b) => b.page === 3);
  assert.ok(p1.length >= 1 && p3.length >= 1, "web search pages too");
  assert.equal(p1.length, p3.length, "same queries, one page further");
  delete process.env.SERPER_API_KEY;
});
