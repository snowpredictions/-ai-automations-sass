/** AI Search Health: how ready the site is to be read and quoted by AI assistants.
 *
 *  Not traffic and not a ranking — the average of a few things this audit measured itself, each
 *  shipped next to the number so the report can show what it is made of. A part that could not be
 *  measured is left out of the average, never counted as a pass or a fail. */
import type { PageFacts } from "./checks.js";
import type { BotAccess } from "./robots.js";

export type AiHealthPart = { id: string; label: string; pct: number; detail: string };
export type AiHealth = { score: number; parts: AiHealthPart[] };

export function aiSearchHealth(facts: PageFacts[], bots: BotAccess[] | null): AiHealth | null {
  const read = facts.filter((f) => f.readable);
  if (!read.length) return null;
  const parts: AiHealthPart[] = [];
  const add = (id: string, label: string, ok: number, of: number, unit: string) =>
    parts.push({ id, label, pct: Math.round((ok / of) * 100), detail: `${ok} of ${of} ${unit}` });

  if (bots?.length) add("bots", "AI assistants are allowed in", bots.filter((b) => b.allowed).length, bots.length, "AI crawlers");
  add("indexable", "Pages can be indexed", read.filter((f) => !f.noindex).length, read.length, "pages");
  add("basics", "Pages have a title, description and heading", read.filter((f) => f.title && f.description && f.h1Count > 0).length, read.length, "pages");
  add("schema", "Pages carry structured data", read.filter((f) => f.hasStructuredData && !f.invalidStructuredData).length, read.length, "pages");
  add("text", "Pages have enough text to quote", read.filter((f) => f.words >= 150).length, read.length, "pages");

  return { score: Math.round(parts.reduce((n, p) => n + p.pct, 0) / parts.length), parts };
}
