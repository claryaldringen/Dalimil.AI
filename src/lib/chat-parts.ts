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
import { z } from "zod";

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

/**
 * A question with a few fixed answers, shown as a card with one button per
 * option. The server declares the tool without `execute`; the chat answers it
 * with the option the user clicked.
 */
export const OFFER_CHOICES_TOOL = "offerChoices";

export const offerChoicesInputSchema = z.object({
  question: z.string().max(200).optional(),
  options: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        label: z.string().min(1).max(80),
      }),
    )
    .min(1)
    .max(6),
});

export type OfferChoicesInput = z.infer<typeof offerChoicesInputSchema>;
export type OfferChoicesOutput = { chosen: string };
