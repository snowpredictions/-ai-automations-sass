import { AGENT_TYPES, type AgentType } from "../queues.js";

/** One codebase, two Railway services. A browser audit is the heaviest thing this server does,
 *  and it must not be able to take the chat, the scheduler or WhatsApp down with it.
 *
 *    AGENT_ROLE unset / "all"   one service does everything (local, and the old deploy)
 *    AGENT_ROLE="audit"         only the audit queue — no scheduler, no WhatsApp, no brain API
 *    AGENT_ROLE="no-audit"      everything except the audit queue
 */
export type Role = "all" | "audit" | "no-audit";

export function agentRole(raw: string | undefined = process.env.AGENT_ROLE): Role {
  return raw === "audit" || raw === "no-audit" ? raw : "all";
}

export function agentsFor(role: Role): AgentType[] {
  if (role === "audit") return ["audit"];
  if (role === "no-audit") return AGENT_TYPES.filter((t) => t !== "audit");
  return [...AGENT_TYPES];
}
