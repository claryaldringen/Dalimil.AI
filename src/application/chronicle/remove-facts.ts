import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { KnowledgeSourceType } from "@/domain/entities";
import { ORIGIN_LABELS } from "./materials";

/** Facts the user told Dalimil (in the chat or answering his questions). */
const USER_FACTS: KnowledgeSourceType[] = ["manual", "question"];
/** Facts Dalimil found on the internet himself. */
const WEB_FACTS: KnowledgeSourceType[] = ["web"];

export interface RemoveFactsResult {
  ok: true;
  /** Titles of the removed facts. */
  removed: string[];
  refused: { id: string; error: string }[];
}

/**
 * Removes facts that turned out wrong. A fact Dalimil found on the internet
 * goes right away; one the user told him only when the user asked. Materials
 * from files, the municipality's website or public data are never removed
 * here: they say what their source says.
 */
export async function removeFacts(
  deps: {
    knowledgeItemRepository: Pick<
      KnowledgeItemRepository,
      "findById" | "deleteMany"
    >;
  },
  input: { municipalityId: string; ids: string[]; userAsked: boolean },
): Promise<RemoveFactsResult> {
  const removable: { id: string; title: string }[] = [];
  const refused: RemoveFactsResult["refused"] = [];

  for (const id of new Set(input.ids)) {
    const item = await deps.knowledgeItemRepository.findById(id);
    if (!item || item.municipalityId !== input.municipalityId) {
      refused.push({ id, error: "Not found." });
    } else if (WEB_FACTS.includes(item.sourceType)) {
      removable.push(item);
    } else if (USER_FACTS.includes(item.sourceType)) {
      if (input.userAsked) removable.push(item);
      else {
        refused.push({
          id,
          error:
            "The user told you this fact: remove it only when the user asks or agrees (userAsked: true).",
        });
      }
    } else {
      refused.push({
        id,
        error: `Not a fact but a material (${ORIGIN_LABELS[item.sourceType] ?? item.sourceType}); it cannot be removed. Leave it out of the chronicle instead.`,
      });
    }
  }

  if (removable.length > 0) {
    await deps.knowledgeItemRepository.deleteMany(
      input.municipalityId,
      removable.map((item) => item.id),
    );
  }
  return {
    ok: true,
    removed: removable.map((item) => item.title),
    refused,
  };
}
