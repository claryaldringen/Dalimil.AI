import { z } from "zod";
import { NotFoundError } from "@/domain/errors";
import type { Container } from "@/container";
import {
  appendExternalReply,
  appendExternalUserText,
  isLinkLive,
  unseenAppMessagesIn,
} from "@/application/chat/external-conversation";
import { loadOwnChronicle } from "@/application/mcp/chronicle-access";
import { loadChronicleConversation } from "./run-chronicle-chat";

/**
 * Receives what the Claude Code plugin's hooks send: the session opened or
 * closed a chronicle, the user's prompt, Claude's reply. Only a session
 * bound to a chronicle by open_chronicle in the last two hours is recorded.
 */

export const hookInputSchema = z
  .object({
    hook_event_name: z.string(),
    session_id: z.string().min(1).max(200),
    tool_name: z.string().optional(),
    tool_input: z.record(z.string(), z.unknown()).optional(),
    prompt: z.string().optional(),
    last_assistant_message: z.string().optional(),
  })
  .passthrough();

export type HookInput = z.infer<typeof hookInputSchema>;
export type HookOutput = Record<string, unknown>;

/** Longer texts (e.g. a pasted document) are kept shortened. */
const MAX_PUSHED_CHARS = 50_000;

function clip(text: string): string {
  return text.length > MAX_PUSHED_CHARS
    ? `${text.slice(0, MAX_PUSHED_CHARS)}… [zkráceno]`
    : text;
}

const SOURCE = "claude-code" as const;

const CONTEXT_HEADER = "Mezitím v aplikaci Dalimil:\n";
/** Claude Code takes at most 10 000 characters of additional context. */
const MAX_CONTEXT_CHARS = 10_000 - CONTEXT_HEADER.length;

export async function handleClaudeCodeHook(
  container: Container,
  auth: { tokenId: string; userId: string },
  input: HookInput,
): Promise<HookOutput> {
  const links = container.externalLinkRepository;
  const sessionId = input.session_id;

  if (input.hook_event_name === "PostToolUse") {
    const tool = input.tool_name ?? "";
    if (tool.endsWith("__open_chronicle")) {
      const chronicleId = String(input.tool_input?.chronicleId ?? "");
      const entry = await loadOwnChronicle(
        { container, userId: auth.userId },
        chronicleId,
      );
      const link = await links.bindSession(auth.tokenId, entry.id, sessionId);
      const messages = await loadChronicleConversation(container, entry.id);
      await links.setCursor(link.id, messages.at(-1)?.id ?? null);
    } else if (tool.endsWith("__close_chronicle")) {
      await links.deleteSession(auth.tokenId, sessionId);
    }
    return {};
  }

  if (
    input.hook_event_name !== "UserPromptSubmit" &&
    input.hook_event_name !== "Stop"
  ) {
    return {};
  }

  const link = await links.findBySession(auth.tokenId, sessionId);
  if (!link || !isLinkLive(link)) return {};
  const entryId = link.entryId;
  // Membership can end while a session is bound: nothing more is recorded or
  // passed on, and the binding goes.
  try {
    await loadOwnChronicle({ container, userId: auth.userId }, entryId);
  } catch (e) {
    if (!(e instanceof NotFoundError)) throw e;
    await links.deleteSession(auth.tokenId, sessionId);
    return {};
  }

  if (input.hook_event_name === "Stop") {
    const reply = input.last_assistant_message?.trim();
    if (!reply) return {};
    const replyId = await appendExternalReply(container, {
      entryId,
      text: clip(reply),
      source: SOURCE,
    });
    await links.setCursor(link.id, replyId);
    return {};
  }

  const prompt = input.prompt?.trim();
  if (!prompt) return {};
  const conversation = await loadChronicleConversation(container, entryId);
  const unseen = unseenAppMessagesIn(conversation, {
    afterMessageId: link.cursorMessageId,
    maxChars: MAX_CONTEXT_CHARS,
  });

  // The plugin may send a prompt again right after binding; keep it once.
  const last = conversation.at(-1);
  const duplicate =
    last?.role === "user" &&
    last.metadata?.source === SOURCE &&
    last.parts.some((p) => p.type === "text" && p.text === clip(prompt));
  const messageId = duplicate
    ? last.id
    : await appendExternalUserText(container, {
        entryId,
        text: clip(prompt),
        source: SOURCE,
      });
  await links.setCursor(link.id, messageId);

  if (!unseen.text) return {};
  return {
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: CONTEXT_HEADER + unseen.text,
    },
  };
}
