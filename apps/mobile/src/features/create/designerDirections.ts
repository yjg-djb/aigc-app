import type { DesignerSession } from "../../shared/ai/designerClient/index.ts";
import type { CreateConcept } from "./CreateConversation.tsx";

/**
 * The directions the designer offered for the latest turn, when the server is holding generation for the user's pick
 * (2026-10-20: a vague request gets 2-3 directions in different styles). Shown in the existing direction cards; null
 * for an earlier turn or a turn whose generation was already admitted. A single supported
 * direction left after capability checks still needs the user's explicit choice.
 */
export function offeredDirections(session: DesignerSession | null): { readonly messageId: string; readonly concepts: readonly CreateConcept[] } | null {
  const design = session?.design, last = session?.messages.at(-1);
  const turnId = session?.messages.filter(message => message.role === "user").at(-1)?.id;
  if (!session || !design || design.status !== "ready_to_generate" || design.concepts.length < 1 || last?.role !== "assistant"
    || !turnId || session.generationIntent?.id !== turnId || session.generationIntent.state !== "needs_clarification") return null;
  return { messageId: last.id, concepts: design.concepts.map(concept => ({ id: concept.id, title: concept.title, summary: concept.summary,
    keywords: concept.keywords.slice(0, 4), palette: concept.palette.join("、") })) };
}
