/** Run: cd agent-server && npx tsx --test src/lib/whatsapp/declined.test.ts
 *
 *  The audit of a real chat (2026-11-13..27, an ISO-consultancy lead): the customer said "we already have ISO certificates" and "if any needed we
 *  will come back"; the assistant kept chasing for two weeks (one nudge quoting a deadline from general knowledge), claimed "we have sent our
 *  company profile to info@…" (it cannot send anything), and the daily summary listed that closed lead under "Needs you" next to "0 messages
 *  received · Replied: 1". Each failure is a test below. */
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ||= "postgres://unit-test/none";
process.env.SUPABASE_URL ||= "http://unit-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "unit-test";

const { finalizeDecision, parseDecision } = await import("./decide.js");
const { claimsDelivery } = await import("./conversation.js");
const { renderDigest, emptyDigest } = await import("./digest.js");

const D = (reply: string, extra: any = {}) => parseDecision({ intent: "objection", confidence: 0.9, action: "reply", reply, ...extra });
const ctx = (over: any = {}) => ({
  handoffFloor: { yes: false, reason: "" }, unverified: [] as string[], lang: "en" as const, recentOut: [] as string[],
  callWanted: false, priceUnknown: false, lastInbound: "", factsText: "", rewrite: async () => D("x"), ...over,
});

test("a polite no is read as declined, is not an alert, and is answered with a close — not another pitch", async () => {
  const raw = D("Understood. Would you be open to sharing which standards you hold? We can help with gap assessments.", { declined: true, handoff: true });
  assert.equal(raw.declined, true);
  assert.equal(raw.needs_human, true, "objection + handoff would have flagged the owner");
  const r = await finalizeDecision(raw, ctx({ lastInbound: "Hi, we already have ISO certificates, thank you" }));
  assert.equal(r.needs_human, false, "nothing for the owner to do");
  assert.ok(!r.reply.includes("?"), "no question after a no");
  assert.ok(r.reply.length > 0 && r.reply.length < 120, `a one-line close, got: ${r.reply}`);
  assert.equal(r.call?.stage, "none");
});

test("a decline whose whole reply is a question falls back to the standard close", async () => {
  const r = await finalizeDecision(D("Could we have a quick call to discuss?", { declined: true }), ctx());
  assert.match(r.reply, /Understood, thank you/);
  assert.equal(r.templated, true);
});

test("a clean decline reply is kept as the model wrote it", async () => {
  const r = await finalizeDecision(D("Thank you for letting me know — we're here if anything changes.", { declined: true }), ctx());
  assert.equal(r.reply, "Thank you for letting me know — we're here if anything changes.");
});

test("not declined: an ordinary objection still reaches the owner", async () => {
  const r = await finalizeDecision(D("Our price covers audit, certificate and support. Which standard do you need?"), ctx());
  assert.equal(r.declined, false);
  assert.equal(r.needs_human, true);
});

test("claimsDelivery: catches 'we have sent / I will send', leaves honest lines alone", () => {
  for (const bad of [
    "Understood. We have sent our company profile to info@0g.ae for your records.",
    "Certainly, I will send our company profile to info@0g.ae.",
    "I've emailed the brochure just now.",
    "I'm sending the outline right away.",
  ]) assert.equal(claimsDelivery(bad), true, bad);
  for (const ok of [
    "A team member will send it to info@0g.ae.",
    "I can't send files from this chat — our team will email you.",
    "Would you like me to share the details here?",
    "Thanks for sharing your email.",
  ]) assert.equal(claimsDelivery(ok), false, ok);
});

test("a reply that claims to have sent the profile is replaced by the honest line and a person is told", async () => {
  const r = await finalizeDecision(D("Understood. We have sent our company profile to info@0g.ae for your records.", { intent: "other" }), ctx({ lastInbound: "kindly send your profile to info@0g.ae" }));
  assert.ok(!claimsDelivery(r.reply));
  assert.match(r.reply, /can't send files/);
  assert.equal(r.needs_human, true, "someone has to actually send it");
  assert.match(r.reason, /send/i);
});

test("the daily summary: nobody wrote → 'sent follow-ups', never '0 received, replied 1'", () => {
  const t = renderDigest({ ...emptyDigest(), aiReplies: 1 }, { brand: "x", dayLabel: "d" })!;
  assert.ok(!/0 messages received/.test(t));
  assert.match(t, /No customer wrote today/);
  assert.match(t, /Sent: 1 follow-up by the assistant/);
  assert.ok(!t.includes("Replied:"));
});

test("the daily summary: an item that has waited shows how long; a fresh one does not", () => {
  const t = renderDigest({ ...emptyDigest(), received: 1, customers: 1, needsYou: [{ name: "sainiul", reason: "wants a call — today night 8pm", ageDays: 10 }, { name: "New", reason: "asked the price", ageDays: 0 }] }, { brand: "x", dayLabel: "d" })!;
  assert.match(t, /sainiul — wants a call — today night 8pm \(waiting 10 days\)/);
  assert.match(t, /New — asked the price\n|New — asked the price$/m);
  assert.ok(!t.includes("New — asked the price ("));
});
