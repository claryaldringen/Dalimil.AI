import { randomUUID } from "node:crypto";
import type { Container } from "@/container";
import type { ExternalLink } from "@/domain/entities";
import { loadChronicleConversation } from "@/application/use-cases/run-chronicle-chat";
import {
  CHAT_TOOL_LABELS,
  EXTERNAL_SOURCE_LABELS,
  type ChronicleUIMessage,
  type ExternalSource,
} from "@/lib/chronicle-chat";
import { isHiddenMessage } from "@/lib/chat-parts";

/**
 * The part of a chronicle conversation that happens outside the app (Claude
 * Code, other MCP clients). Messages are only appended, so a push never
 * disturbs an in-app turn that is streaming at the same time.
 */

/** A binding without a Dalimil tool call for this long has ended. */
export const LINK_TTL_MS = 2 * 60 * 60 * 1000;

export function isLinkLive(
  link: Pick<ExternalLink, "lastActivityAt">,
  now: Date = new Date(),
): boolean {
  return now.getTime() - link.lastActivityAt.getTime() < LINK_TTL_MS;
}

type Deps = Pick<Container, "chronicleMessageRepository">;

async function save(
  container: Deps,
  entryId: string,
  message: ChronicleUIMessage,
): Promise<void> {
  await container.chronicleMessageRepository.saveMessages(entryId, [
    { id: message.id, role: message.role, message },
  ]);
}

async function lastMessage(
  container: Deps,
  entryId: string,
): Promise<ChronicleUIMessage | undefined> {
  return (await loadChronicleConversation(container, entryId)).at(-1);
}

/** The trailing assistant message of `source` from the current turn. */
function ownTurnMessage(
  message: ChronicleUIMessage | undefined,
  source: ExternalSource,
): message is ChronicleUIMessage {
  return (
    message?.role === "assistant" &&
    message.metadata?.source === source &&
    !message.parts.some((p) => p.type === "text")
  );
}

export async function appendExternalUserText(
  container: Deps,
  input: { entryId: string; text: string; source: ExternalSource },
): Promise<string> {
  const message: ChronicleUIMessage = {
    id: randomUUID(),
    role: "user",
    metadata: { source: input.source },
    parts: [{ type: "text", text: input.text }],
  };
  await save(container, input.entryId, message);
  return message.id;
}

export async function appendActionNote(
  container: Deps,
  input: { entryId: string; note: string; source: ExternalSource },
): Promise<void> {
  const last = await lastMessage(container, input.entryId);
  const lastPart = last?.parts.at(-1);
  if (ownTurnMessage(last, input.source) && lastPart?.type === "data-actions") {
    await save(container, input.entryId, {
      ...last,
      parts: [
        ...last.parts.slice(0, -1),
        {
          type: "data-actions",
          data: { notes: [...lastPart.data.notes, input.note] },
        },
      ],
    });
    return;
  }
  await save(container, input.entryId, {
    id: randomUUID(),
    role: "assistant",
    metadata: { source: input.source },
    parts: [{ type: "data-actions", data: { notes: [input.note] } }],
  });
}

export async function appendExternalReply(
  container: Deps,
  input: { entryId: string; text: string; source: ExternalSource },
): Promise<string> {
  const last = await lastMessage(container, input.entryId);
  if (ownTurnMessage(last, input.source)) {
    await save(container, input.entryId, {
      ...last,
      parts: [...last.parts, { type: "text", text: input.text }],
    });
    return last.id;
  }
  const message: ChronicleUIMessage = {
    id: randomUUID(),
    role: "assistant",
    metadata: { source: input.source },
    parts: [{ type: "text", text: input.text }],
  };
  await save(container, input.entryId, message);
  return message.id;
}

/**
 * One exchange of a client without hooks, recorded after the reply: the
 * user's message goes before the notes its tool calls already left, and the
 * reply joins those notes. Returns the id of the reply message.
 */
export async function appendExternalExchange(
  container: Deps,
  input: {
    entryId: string;
    userText: string;
    reply: string;
    source: ExternalSource;
  },
): Promise<string> {
  const last = await lastMessage(container, input.entryId);
  const user: ChronicleUIMessage = {
    id: randomUUID(),
    role: "user",
    metadata: { source: input.source },
    parts: [{ type: "text", text: input.userText }],
  };
  const reply: ChronicleUIMessage = ownTurnMessage(last, input.source)
    ? {
        ...last,
        id: randomUUID(),
        parts: [...last.parts, { type: "text", text: input.reply }],
      }
    : {
        id: randomUUID(),
        role: "assistant",
        metadata: { source: input.source },
        parts: [{ type: "text", text: input.reply }],
      };
  await container.chronicleMessageRepository.saveMessages(
    input.entryId,
    [user, reply].map((m) => ({ id: m.id, role: m.role, message: m })),
    { removeIds: ownTurnMessage(last, input.source) ? [last.id] : [] },
  );
  return reply.id;
}

/**
 * Messages written in the app after `afterMessageId`, as text for the tool.
 * When the cursor message no longer exists (the app dropped it on a retry),
 * nothing is returned and the cursor moves to the end.
 */
export async function unseenAppMessages(
  container: Deps,
  input: {
    entryId: string;
    afterMessageId: string | null;
    /** Longest text to return; the oldest messages are left out first. */
    maxChars?: number;
  },
): Promise<{ text: string | null; lastMessageId: string | null }> {
  const messages = await loadChronicleConversation(container, input.entryId);
  return unseenAppMessagesIn(messages, input);
}

/** `unseenAppMessages` of a conversation the caller has loaded already. */
export function unseenAppMessagesIn(
  messages: ChronicleUIMessage[],
  input: { afterMessageId: string | null; maxChars?: number },
): { text: string | null; lastMessageId: string | null } {
  const lastMessageId = messages.at(-1)?.id ?? input.afterMessageId;
  const index = input.afterMessageId
    ? messages.findIndex((m) => m.id === input.afterMessageId)
    : -1;
  if (input.afterMessageId && index === -1) {
    return { text: null, lastMessageId };
  }
  const unseen = messages.slice(index + 1).filter((m) => !m.metadata?.source);
  const text = conversationAsText(unseen, input.maxChars);
  return { text: text || null, lastMessageId };
}

function messageText(message: ChronicleUIMessage): string {
  const pieces: string[] = [];
  for (const part of message.parts) {
    if (part.type === "text") {
      if (part.text.trim()) pieces.push(part.text.trim());
    } else if (part.type === "data-attachments") {
      for (const file of part.data.files) {
        pieces.push(`[příloha: ${file.fileName}]`);
      }
    } else if (part.type === "data-actions") {
      pieces.push(`[akce: ${part.data.notes.join("; ")}]`);
    } else if (part.type.startsWith("tool-")) {
      const name = part.type.slice("tool-".length);
      pieces.push(`[nástroj: ${CHAT_TOOL_LABELS[name]?.done ?? name}]`);
    }
  }
  return pieces.join(" ");
}

function speaker(message: ChronicleUIMessage): string {
  const source = message.metadata?.source;
  if (message.role === "user") {
    return source
      ? `Uživatel (${EXTERNAL_SOURCE_LABELS[source].name})`
      : "Uživatel";
  }
  return source ? EXTERNAL_SOURCE_LABELS[source].name : "Dalimil";
}

const TRIMMED_NOTE = "[Starší část rozhovoru vynechána.]";

/**
 * The conversation as plain text, oldest first. A long conversation loses
 * its oldest messages (with a note saying so) to stay within `maxChars`.
 */
export function conversationAsText(
  messages: ChronicleUIMessage[],
  maxChars = 60_000,
): string {
  const blocks = messages
    .filter((m) => !isHiddenMessage(m) && m.role !== "system")
    .map((m) => {
      const text = messageText(m);
      return text ? `${speaker(m)}: ${text}` : null;
    })
    .filter((b): b is string => b !== null);

  const whole = blocks.join("\n\n");
  if (whole.length <= maxChars) return whole;

  // Room for the note that says the oldest part was left out.
  const budget = Math.max(0, maxChars - TRIMMED_NOTE.length - 2);
  const kept: string[] = [];
  let size = 0;
  for (let i = blocks.length - 1; i >= 0; i--) {
    const extra = blocks[i].length + (kept.length > 0 ? 2 : 0);
    if (size + extra > budget) break;
    kept.unshift(blocks[i]);
    size += extra;
  }
  if (kept.length === 0 && blocks.length > 0) {
    kept.push(blocks[blocks.length - 1].slice(-budget));
  }
  return [TRIMMED_NOTE, ...kept].join("\n\n").slice(0, maxChars);
}
