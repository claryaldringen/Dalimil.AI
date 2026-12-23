/**
 * Data parts shared by every chat (setup and chronicle), client and server.
 *
 * - `data-attachments` sits in a user message next to its text and lists the
 *   files the user attached. Only references are stored; the server turns them
 *   into short notes for the model.
 * - `data-trigger` makes up a hidden user message that starts a turn without
 *   the user typing: Dalimil's greeting, a chronicle just created in the
 *   new-chronicle conversation, files that finished processing, or the
 *   payment for the chronicle that has arrived.
 */
import type { UIMessage } from "ai";
import { z } from "zod";
import type { ActivityEvent } from "./activity";

/** Upper bound for the text of one user message (checked by the server). */
export const MAX_USER_TEXT_CHARS = 10_000;

export type ChatTrigger =
  | { kind: "kickoff" }
  | { kind: "chronicle-created" }
  | { kind: "website-read" }
  | { kind: "uploads-processed"; uploadIds: string[] }
  /** The chronicle is paid: Dalimil goes on with what the user asked for. */
  | { kind: "payment-received" };

export interface AttachmentRef {
  uploadId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
}

export type ChatDataParts = {
  trigger: ChatTrigger;
  attachments: { files: AttachmentRef[] };
  /** Transient progress of a running tool (src/lib/activity.ts). */
  activity: ActivityEvent;
};

/**
 * `messages` without the empty replies a broken-off turn leaves behind (the
 * page closed or the model failed before Dalimil said anything).
 */
export function withoutEmptyReplies<M extends UIMessage>(messages: M[]): M[] {
  return messages.filter((m) => m.role !== "assistant" || m.parts.length > 0);
}

/**
 * Metadata the server sets on a user message whose turn the user stopped
 * before Dalimil said anything: it is the user's decision, so the message is
 * not asked again.
 */
export interface StoppedTurnMetadata {
  stopped?: boolean;
}

/**
 * Whether the conversation ends with a message written in the app that
 * Dalimil never answered: its turn broke off. A message from a tool outside
 * the app (Claude Code) is answered there, and one whose turn the user
 * stopped stays unanswered.
 */
export function replyBrokeOff(messages: UIMessage[]): boolean {
  const last = messages.at(-1);
  if (last?.role !== "user") return false;
  const metadata = last.metadata as
    | ({ source?: string } & StoppedTurnMetadata)
    | undefined;
  return !metadata?.source && !metadata?.stopped;
}

/**
 * `messages` of a turn the user stopped: when Dalimil said nothing (the
 * conversation, without empty replies, ends with the user's message), that
 * message is marked stopped, so a page loaded later does not ask it again.
 */
export function markStoppedTurn<M extends UIMessage>(messages: M[]): M[] {
  const last = withoutEmptyReplies(messages).at(-1);
  if (last?.role !== "user") return messages;
  return messages.map((m) =>
    m === last
      ? { ...m, metadata: { ...(m.metadata ?? {}), stopped: true } }
      : m,
  );
}

/** The text the user wrote in a message (none in a hidden trigger). */
export function messageText(message: UIMessage): string {
  return message.parts
    .flatMap((p) => (p.type === "text" ? [p.text] : []))
    .join("\n\n");
}

/**
 * Whether the stored conversation got further than the one shown: more
 * messages, or a last message with more text or more parts (a tool's
 * result). A reply cut off by a server error is stored as far as the page
 * saw it, so it is not.
 */
export function storedGotFurther(
  stored: UIMessage[],
  shown: UIMessage[],
): boolean {
  const progress = (messages: UIMessage[]) => {
    const last = messages.at(-1);
    return [
      messages.length,
      last ? messageText(last).length : 0,
      last?.parts.length ?? 0,
    ];
  };
  const [a, b] = [progress(stored), progress(shown)];
  const i = a.findIndex((n, k) => n !== b[k]);
  return i !== -1 && a[i] > b[i];
}

/** Whether `messages` already hold a trigger of this kind. */
export function hasTrigger(
  messages: UIMessage[],
  kind: ChatTrigger["kind"],
): boolean {
  return messages.some((m) =>
    m.parts.some(
      (p) =>
        p.type === "data-trigger" &&
        (p as { data?: { kind?: unknown } }).data?.kind === kind,
    ),
  );
}

/**
 * Whether a chronicle's conversation ends where the new-chronicle
 * conversation created it, so Dalimil should start it on his own.
 */
export function chronicleStartsHere(messages: UIMessage[]): boolean {
  const last = messages.at(-1);
  if (!last || last.role !== "assistant") return false;
  if (hasTrigger(messages, "chronicle-created")) return false;
  return last.parts.some((p) => {
    const part = p as { type: string; state?: string; output?: unknown };
    return (
      part.type === "tool-createChronicle" &&
      part.state === "output-available" &&
      (part.output as { ok?: unknown } | undefined)?.ok === true
    );
  });
}

/**
 * Whether Dalimil went on before the website was read (a readWebsite result
 * with `finished: false`) and has not been told yet that it is done.
 */
export function awaitsWebsiteRead(messages: UIMessage[]): boolean {
  let waiting = false;
  for (const message of messages) {
    for (const p of message.parts) {
      const part = p as {
        type: string;
        state?: string;
        output?: unknown;
        data?: { kind?: unknown };
      };
      if (
        part.type === "tool-readWebsite" &&
        part.state === "output-available"
      ) {
        waiting =
          (part.output as { finished?: unknown } | undefined)?.finished ===
          false;
      } else if (
        part.type === "data-trigger" &&
        part.data?.kind === "website-read"
      ) {
        waiting = false;
      }
    }
  }
  return waiting;
}

/**
 * Whether Dalimil's last message waits for the user: a choice card not yet
 * answered or a step waiting for approval. A trigger sent now would close it
 * unanswered, so triggers wait for the answer.
 */
export function waitsForUser(messages: UIMessage[]): boolean {
  const last = messages.at(-1);
  if (last?.role !== "assistant") return false;
  return last.parts.some((p) => {
    const state = (p as { state?: string }).state;
    return (
      state === "approval-requested" ||
      (state === "input-available" && p.type === `tool-${OFFER_CHOICES_TOOL}`)
    );
  });
}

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
