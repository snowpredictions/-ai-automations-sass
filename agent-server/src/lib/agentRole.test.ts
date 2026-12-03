import { test } from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_URL ??= "postgres://x:y@localhost:5432/z";
process.env.SUPABASE_URL ??= "http://localhost";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "x";

test("the two services split the queues with nothing lost and nothing shared", async () => {
  const { agentRole, agentsFor } = await import("./agentRole.js");
  assert.equal(agentRole(undefined), "all");
  assert.equal(agentRole("typo"), "all");
  const audit = agentsFor("audit");
  const rest = agentsFor("no-audit");
  assert.deepEqual(audit, ["audit"]);
  assert.deepEqual([...audit, ...rest].sort(), agentsFor("all").sort());
});
