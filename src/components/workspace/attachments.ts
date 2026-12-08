/**
 * Pure helpers for files attached in the chat.
 */
import type { UIMessage } from "ai";
import {
  waitsForUser,
  type AttachmentRef,
  type ChatTrigger,
} from "@/lib/chat-parts";

export type UploadState = "processing" | "completed" | "failed";

const plural = new Intl.PluralRules("cs");

/** "1 podklad", "2 podklady", "5 podkladů". */
export function pluralPodklady(n: number): string {
  switch (plural.select(n)) {
    case "one":
      return `${n} podklad`;
    case "few":
      return `${n} podklady`;
    default:
      return `${n} podkladů`;
  }
}

type AnyPart = { type: string; data?: unknown };

/** Attachments listed in a message (empty when it has none). */
export function attachmentsOf(message: UIMessage): AttachmentRef[] {
  return (message.parts as AnyPart[]).flatMap((p) =>
    p.type === "data-attachments"
      ? ((p.data as { files?: AttachmentRef[] })?.files ?? [])
      : [],
  );
}

function triggeredIds(message: UIMessage): string[] {
  return (message.parts as AnyPart[]).flatMap((p) => {
    if (p.type !== "data-trigger") return [];
    const trigger = p.data as ChatTrigger;
    return trigger?.kind === "uploads-processed" ? trigger.uploadIds : [];
  });
}

/**
 * Upload ids for an automatic "files are done" turn, or null.
 *
 * Looks at the latest user message with attachments. Fires once Dalimil has
 * answered that message, every file is done (or failed), at least one of them
 * was still being read when it was sent (`awaiting`), no later trigger
 * already reported them, and no question of Dalimil's waits for an answer.
 */
export function uploadsReadyTrigger(
  messages: UIMessage[],
  statuses: Record<string, UploadState>,
  awaiting: ReadonlySet<string>,
): string[] | null {
  let index = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user" && attachmentsOf(messages[i]).length) {
      index = i;
      break;
    }
  }
  if (index === -1) return null;
  if (waitsForUser(messages)) return null;

  const ids = attachmentsOf(messages[index]).map((f) => f.uploadId);
  const later = messages.slice(index + 1);
  if (!later.some((m) => m.role === "assistant")) return null;
  const reported = new Set(later.flatMap(triggeredIds));
  if (ids.every((id) => reported.has(id))) return null;
  if (!ids.some((id) => awaiting.has(id))) return null;

  const done = ids.every(
    (id) => statuses[id] === "completed" || statuses[id] === "failed",
  );
  return done ? ids : null;
}
