/** TOP-UP rounds for the lead finder — pure helpers, no network, no database.
 *
 *  The finder used to search ONCE. Quality gates then (rightly) drop most candidates — already in the list, site unreadable, not a buyer,
 *  below the score line — so "10 leads" often came back as 2 or 3 (live data: 92 candidates seen, 48 already known, 21 unfit, 15 with an
 *  unreadable site, 7 leads). The gates stay exactly as strict; when a round falls short the agent now asks for the NEXT page of results
 *  and runs the same pipeline on the businesses it has not seen yet, until the target is met or the rounds / time run out.
 *
 *  agents/leads.ts does the orchestration; this file holds the parts that can be tested on their own. */
import { domainOf, nameKey, phoneKey, stripWww } from "./compliance.js";
import type { Candidate } from "./sources.js";
import type { Drop, DropStage, PipelineResult } from "./pipeline.js";

/** How many rounds (the first search counts as round 1). `LEADS_TOPUP_ROUNDS=1` turns the top-up off. */
export function maxRounds(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.LEADS_TOPUP_ROUNDS);
  return Number.isFinite(n) && n >= 1 ? Math.min(5, Math.floor(n)) : 3;
}

/** Wall-clock budget for all the extra rounds together, so a slow source can never turn one request into a ten-minute job. */
export const TOPUP_BUDGET_MS = 4 * 60_000;

/** Is another round worth starting? */
export function shouldTopUp(o: { found: number; target: number; round: number; rounds: number; elapsedMs: number; lastRoundNew: number | null }): boolean {
  if (o.found >= o.target) return false;
  if (o.round >= o.rounds) return false;
  if (o.elapsedMs >= TOPUP_BUDGET_MS) return false;
  if (o.lastRoundNew === 0) return false; // the last page brought nothing new: the source is exhausted, more rounds only spend quota
  return true;
}

/** What the run has already seen, across rounds. Mutated by `pickNew`. */
export type Seen = { keys: Set<string> };
export const newSeen = (): Seen => ({ keys: new Set() });

const keyOf = (c: Candidate): string => {
  const d = c.domain ? stripWww(c.domain) : domainOf(c.website);
  return d ? `d:${d}` : `n:${nameKey(c.name) || c.name.toLowerCase()}`;
};

/** Remember the first round's candidates, so a later page that returns the same business does not count as new. */
export function markSeen(seen: Seen, candidates: Candidate[]): void {
  for (const c of candidates) seen.keys.add(keyOf(c));
}

/** The candidates worth running the pipeline on: not seen in an earlier round, and not already in the tenant's leads (by domain, phone or
 *  name). Filtering HERE, before the pipeline, is the point: a duplicate that reaches the pipeline still uses up a candidate slot. */
export function pickNew(
  candidates: Candidate[],
  seen: Seen,
  known: { domains: Set<string>; phones: Set<string>; names: Set<string> },
): { fresh: Candidate[]; alreadyKnown: number; repeats: number } {
  const fresh: Candidate[] = [];
  let alreadyKnown = 0;
  let repeats = 0;
  for (const c of candidates) {
    const k = keyOf(c);
    if (seen.keys.has(k)) { repeats++; continue; }
    seen.keys.add(k);
    const d = c.domain ? stripWww(c.domain) : domainOf(c.website);
    const p = phoneKey(c.phone);
    const n = nameKey(c.name);
    if ((d && known.domains.has(d)) || (p && known.phones.has(p)) || (n && known.names.has(n))) { alreadyKnown++; continue; }
    fresh.push(c);
  }
  return { fresh, alreadyKnown, repeats };
}

/** Round results, summed. `region` is the first round's (it is the same for every round of one run). */
export function mergeResults(a: PipelineResult, b: PipelineResult): PipelineResult {
  return {
    leads: [...a.leads, ...b.leads],
    dropped: [...a.dropped, ...b.dropped],
    stats: {
      considered: a.stats.considered + b.stats.considered,
      researched: a.stats.researched + b.stats.researched,
      qualified: a.stats.qualified + b.stats.qualified,
      drafted: a.stats.drafted + b.stats.drafted,
    },
    region: a.region,
  };
}

const STAGE_WORDS: Partial<Record<DropStage, string>> = {
  duplicate: "were already in your list",
  suppressed: "are on your do-not-contact list",
  research: "had no website we could read",
  unfit: "did not look like buyers",
  competitor: "looked like competitors",
  qualify: "scored below the quality line",
  compliance: "could not be contacted under the rules for their region",
  ceiling: "hit a per-run limit",
};

/** One honest sentence for when the target was not reached: how many were looked at and where they went. "" when the target was met. */
export function shortfallNote(o: { target: number; found: number; considered: number; rounds: number; dropped: Pick<Drop, "stage">[]; alreadyKnownEarly?: number }): string {
  if (o.found >= o.target) return "";
  const by: Partial<Record<DropStage, number>> = {};
  for (const d of o.dropped) by[d.stage] = (by[d.stage] ?? 0) + 1;
  if (o.alreadyKnownEarly) by.duplicate = (by.duplicate ?? 0) + o.alreadyKnownEarly;
  const parts = (Object.entries(by) as [DropStage, number][])
    .filter(([s, n]) => n > 0 && STAGE_WORDS[s])
    .sort((x, y) => y[1] - x[1])
    .slice(0, 4)
    .map(([s, n]) => `${n} ${STAGE_WORDS[s]}`);
  const where = parts.length ? ` Of the rest, ${parts.join(", ")}.` : "";
  const more = o.rounds > 1 ? ` Searched ${o.rounds} rounds.` : "";
  return `Found ${o.found} of the ${o.target} you asked for after looking at ${o.considered} businesses.${where}${more} Try a different area or category for more.`;
}
