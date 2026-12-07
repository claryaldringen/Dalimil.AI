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
import { ValidationError } from "@/domain/errors";

export class InvalidChatMessageError extends ValidationError {
  constructor(message = "Invalid chat message") {
    super(message);
    this.name = "InvalidChatMessageError";
  }
}

/** Upper bound for a client tool output, as JSON. */
const MAX_CLIENT_OUTPUT_CHARS = 10_000;
const MAX_REASON_CHARS = 500;

type AnyPart = Record<string, unknown> & { type: string };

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
    return index === -1
      ? [...history, incoming]
      : [...history.slice(0, index), incoming];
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

  return [
    ...history.slice(0, index),
    { ...stored, parts: parts as unknown as M["parts"] },
  ];
}
