/**
 * Merges the message a chat client sends into the stored conversation.
 *
 * The client sends either a new user message or the last assistant message
 * again, after it answered a client-side tool call (e.g. the browser location)
 * or an approval request (e.g. "Ano, je to naše obec"). Assistant content
 * from the client is never trusted: from such a message the server takes only
 * those two kinds of answers, and only for calls it stored itself.
 */

import type { UIMessage } from "ai";
import { z } from "zod";
import { ValidationError } from "@/domain/errors";
import { shouldSendAutomatically } from "@/lib/chat-continuation";
import {
  awaitsWebsiteRead,
  hasTrigger,
  MAX_USER_TEXT_CHARS,
} from "@/lib/chat-parts";

export class InvalidChatMessageError extends ValidationError {
  constructor(message = "Invalid chat message") {
    super(message);
    this.name = "InvalidChatMessageError";
  }
}

/** Upper bound for a client tool output, as JSON. */
const MAX_CLIENT_OUTPUT_CHARS = 10_000;
const MAX_REASON_CHARS = 500;
const MAX_FILES_PER_MESSAGE = 20;

const TEXT_ANSWER_REASON =
  "The user answered in the chat instead of pressing the button.";
const INTERRUPTED_ERROR = "Interrupted before it finished.";

type AnyPart = Record<string, unknown> & { type: string };

/**
 * What a user message may contain. Anything else (files with URLs, tool
 * parts, unknown data) is refused: the model would fetch file URLs on the
 * server, and the history is resent on every turn.
 */
const userPartSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("text"),
    text: z.string().max(MAX_USER_TEXT_CHARS),
  }),
  z.object({
    type: z.literal("data-attachments"),
    data: z.object({
      files: z
        .array(
          z.object({
            uploadId: z.string().min(1).max(100),
            fileName: z.string().min(1).max(255),
            mimeType: z.string().max(200),
            fileSize: z.number().int().min(0),
          }),
        )
        .min(1)
        .max(MAX_FILES_PER_MESSAGE),
    }),
  }),
  z.object({
    type: z.literal("data-trigger"),
    data: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("kickoff") }),
      z.object({ kind: z.literal("chronicle-created") }),
      z.object({ kind: z.literal("website-read") }),
      z.object({ kind: z.literal("payment-received") }),
      z.object({
        kind: z.literal("uploads-processed"),
        uploadIds: z
          .array(z.string().min(1).max(100))
          .min(1)
          .max(MAX_FILES_PER_MESSAGE),
      }),
    ]),
  }),
]);
type UserPart = z.infer<typeof userPartSchema>;

/** Upload ids attached in `history`, and those already reported as done. */
function uploadsIn(history: UIMessage[]) {
  const attached = new Set<string>();
  const reported = new Set<string>();
  for (const message of history) {
    for (const part of message.parts as unknown as AnyPart[]) {
      const data = part.data as
        | {
            files?: { uploadId?: unknown }[];
            kind?: unknown;
            uploadIds?: unknown;
          }
        | undefined;
      if (part.type === "data-attachments") {
        for (const f of data?.files ?? []) {
          if (typeof f.uploadId === "string") attached.add(f.uploadId);
        }
      } else if (
        part.type === "data-trigger" &&
        data?.kind === "uploads-processed" &&
        Array.isArray(data.uploadIds)
      ) {
        for (const id of data.uploadIds) reported.add(String(id));
      }
    }
  }
  return { attached, reported };
}

/** The parts of a user message, checked and stripped to known fields. */
function checkUserParts(parts: unknown, history: UIMessage[]): UserPart[] {
  const parsed = z.array(userPartSchema).min(1).safeParse(parts);
  if (!parsed.success) throw new InvalidChatMessageError();
  const result = parsed.data;

  const triggers = result.filter((p) => p.type === "data-trigger");
  if (triggers.length > 0 && result.length > 1) {
    throw new InvalidChatMessageError();
  }
  if (
    result.every((p) => p.type === "text" && !p.text.trim()) ||
    result.some(
      (p) => p.type === "text" && !p.text.trim() && result.length === 1,
    )
  ) {
    throw new InvalidChatMessageError();
  }

  const trigger = triggers[0]?.data;
  if (trigger?.kind === "kickoff" && history.length > 0) {
    // Dalimil greets only an empty conversation.
    throw new InvalidChatMessageError();
  }
  if (
    trigger?.kind === "chronicle-created" &&
    (history.length === 0 || hasTrigger(history, "chronicle-created"))
  ) {
    // A chronicle starts once, after the new-chronicle conversation moved in.
    throw new InvalidChatMessageError();
  }
  if (trigger?.kind === "payment-received" && history.length === 0) {
    // Dalimil goes on with what the user asked for, so something was asked.
    // Whether the chronicle is paid is checked by the chat route's gate.
    throw new InvalidChatMessageError();
  }
  if (trigger?.kind === "website-read" && !awaitsWebsiteRead(history)) {
    // Only an unfinished read is reported, once.
    throw new InvalidChatMessageError();
  }
  if (trigger?.kind === "uploads-processed") {
    const { attached, reported } = uploadsIn(history);
    if (trigger.uploadIds.some((id) => !attached.has(id) || reported.has(id))) {
      throw new InvalidChatMessageError();
    }
  }
  return result;
}

const FINAL_STATES = new Set([
  "output-available",
  "output-error",
  "output-denied",
]);

/**
 * Tool calls a new user message leaves behind can no longer be answered: an
 * approval card the user answered by typing counts as declined, anything
 * else unfinished as interrupted. Keeps the history valid for the model.
 */
function closeUnfinishedTools<M extends UIMessage>(messages: M[]): M[] {
  return messages.map((message) => {
    if (message.role !== "assistant") return message;
    let changed = false;
    const parts = (message.parts as unknown as AnyPart[]).map((part) => {
      if (toolName(part) === null || FINAL_STATES.has(String(part.state))) {
        return part;
      }
      changed = true;
      const approval = part.approval as
        | { id: string; approved?: boolean; reason?: string }
        | undefined;
      if (part.state === "approval-requested" && approval) {
        return {
          ...part,
          state: "output-denied",
          approval: {
            id: approval.id,
            approved: false,
            reason: TEXT_ANSWER_REASON,
          },
        };
      }
      if (part.state === "approval-responded" && approval?.approved === false) {
        return { ...part, state: "output-denied" };
      }
      return { ...part, state: "output-error", errorText: INTERRUPTED_ERROR };
    });
    return changed
      ? ({ ...message, parts: parts as unknown as M["parts"] } as M)
      : message;
  });
}

function toolName(part: AnyPart): string | null {
  return part.type.startsWith("tool-") ? part.type.slice(5) : null;
}

function answeredPart(
  stored: AnyPart,
  incoming: AnyPart | undefined,
  clientTools: readonly string[],
): AnyPart {
  if (!incoming || incoming.type !== stored.type) return stored;
  if (incoming.toolCallId !== stored.toolCallId) return stored;

  const name = toolName(stored);
  if (name === null) return stored;

  // (a) Output of a tool that runs in the browser.
  if (clientTools.includes(name) && stored.state === "input-available") {
    if (incoming.state === "output-available") {
      const json = JSON.stringify(incoming.output ?? null);
      if (json.length > MAX_CLIENT_OUTPUT_CHARS) return stored;
      return {
        ...stored,
        state: "output-available",
        output: JSON.parse(json),
      };
    }
    if (
      incoming.state === "output-error" &&
      typeof incoming.errorText === "string"
    ) {
      return {
        ...stored,
        state: "output-error",
        errorText: incoming.errorText.slice(0, MAX_REASON_CHARS),
      };
    }
    return stored;
  }

  // (b) The user's answer to an approval request.
  if (stored.state === "approval-requested") {
    const requested = stored.approval as { id: string };
    const answer = incoming.approval as
      | { id?: unknown; approved?: unknown; reason?: unknown }
      | undefined;
    if (
      incoming.state === "approval-responded" &&
      answer?.id === requested.id &&
      typeof answer.approved === "boolean"
    ) {
      return {
        ...stored,
        state: "approval-responded",
        approval: {
          id: requested.id,
          approved: answer.approved,
          ...(typeof answer.reason === "string"
            ? { reason: answer.reason.slice(0, MAX_REASON_CHARS) }
            : {}),
        },
      };
    }
  }

  return stored;
}

export function mergeIncomingMessage<M extends UIMessage>(
  history: M[],
  incoming: M,
  options: { clientTools: readonly string[] },
): M[] {
  const index = history.findIndex((m) => m.id === incoming.id);

  if (incoming.role === "user") {
    // Only the last user message can be sent again (a retry); it replaces
    // itself and the answer that followed.
    if (
      index !== -1 &&
      history.slice(index + 1).some((m) => m.role === "user")
    ) {
      throw new InvalidChatMessageError();
    }
    const before = index === -1 ? history : history.slice(0, index);
    if (index !== -1 && history[index].role !== "user") {
      throw new InvalidChatMessageError();
    }
    const parts = checkUserParts(incoming.parts, before);
    // Metadata (e.g. the source of a message) is set by the server only.
    const { metadata: _clientMetadata, ...message } = incoming;
    return [
      ...closeUnfinishedTools(before),
      { ...message, parts: parts as unknown as M["parts"] } as M,
    ];
  }

  if (incoming.role !== "assistant") {
    throw new InvalidChatMessageError();
  }
  // Only the latest assistant message can be waiting for an answer.
  if (index === -1 || index !== history.length - 1) {
    throw new InvalidChatMessageError();
  }
  const stored = history[index];
  if (stored.role !== "assistant") throw new InvalidChatMessageError();

  const incomingById = new Map<string, AnyPart>();
  for (const part of incoming.parts as unknown as AnyPart[]) {
    if (typeof part.toolCallId === "string") {
      incomingById.set(part.toolCallId, part);
    }
  }

  const parts = (stored.parts as unknown as AnyPart[]).map((part) =>
    typeof part.toolCallId === "string"
      ? answeredPart(
          part,
          incomingById.get(part.toolCallId),
          options.clientTools,
        )
      : part,
  );

  const merged = [
    ...history.slice(0, index),
    { ...stored, parts: parts as unknown as M["parts"] },
  ];
  // Nothing new answered: there is nothing for the server to continue.
  if (!shouldSendAutomatically(merged, options.clientTools)) {
    throw new InvalidChatMessageError();
  }
  return merged;
}
