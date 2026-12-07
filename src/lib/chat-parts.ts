/**
 * Data parts shared by every chat (setup and chronicle), client and server.
 *
 * - `data-attachments` sits in a user message next to its text and lists the
 *   files the user attached. Only references are stored; the server turns them
 *   into short notes for the model.
 * - `data-trigger` makes up a hidden user message that starts a turn without
 *   the user typing: Dalimil's greeting, or files that finished processing.
 */
import type { UIMessage } from "ai";

/** Upper bound for the text of one user message (checked by the server). */
export const MAX_USER_TEXT_CHARS = 10_000;

export type ChatTrigger =
  | { kind: "kickoff" }
  | { kind: "uploads-processed"; uploadIds: string[] };

export interface AttachmentRef {
  uploadId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
}

export type ChatDataParts = {
  trigger: ChatTrigger;
  attachments: { files: AttachmentRef[] };
};

/** A user message made only of triggers: sent, stored, never shown. */
export function isHiddenMessage(message: UIMessage): boolean {
  return (
    message.role === "user" &&
    message.parts.length > 0 &&
    message.parts.every((p) => p.type === "data-trigger")
  );
}
