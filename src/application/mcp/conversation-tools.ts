import { z } from "zod";
import {
  appendExternalExchange,
  unseenAppMessages,
} from "@/application/chat/external-conversation";
import { MAX_USER_TEXT_CHARS } from "@/lib/chat-parts";
import { loadOwnChronicle } from "./chronicle-access";
import type { McpContext, McpToolDef } from "./mcp-context";

const chronicleId = z.string().min(1);
/** What the app passes on in one tool result stays well within its limit. */
const NEW_APP_MESSAGES_MAX_CHARS = 20_000;

/**
 * Keeping the conversation in the chronicle. The Claude Code plugin does it
 * with hooks; other clients call record_exchange after every reply.
 */
export function conversationTools(ctx: McpContext): McpToolDef[] {
  const { container: c } = ctx;

  const close: McpToolDef = {
    name: "close_chronicle",
    description:
      "Call when the user moves on to something other than the chronicle. The conversation stops being recorded until open_chronicle is called again.",
    inputSchema: { chronicleId },
    handler: async ({ chronicleId }: { chronicleId: string }) => {
      await loadOwnChronicle(ctx, chronicleId);
      return { ok: true };
    },
  };
  if (ctx.client !== "generic") return [close];

  const record: McpToolDef = {
    name: "record_exchange",
    description:
      "After every reply while a chronicle is open: records the user's message and your reply word for word in the chronicle's conversation. Returns what the user wrote in the app meanwhile (newAppMessages) – take it into account.",
    inputSchema: {
      chronicleId,
      userMessage: z.string().min(1).max(MAX_USER_TEXT_CHARS),
      reply: z.string().min(1).max(50_000),
    },
    handler: async (input: {
      chronicleId: string;
      userMessage: string;
      reply: string;
    }) => {
      const entry = await loadOwnChronicle(ctx, input.chronicleId);
      const existing = await c.externalLinkRepository.findGeneric(
        ctx.tokenId,
        entry.id,
      );
      const link =
        existing ??
        (await c.externalLinkRepository.upsertGeneric(ctx.tokenId, entry.id));
      // Without open_chronicle first there is no cursor: nothing is unseen.
      const unseen = existing
        ? await unseenAppMessages(c, {
            entryId: entry.id,
            afterMessageId: link.cursorMessageId,
            maxChars: NEW_APP_MESSAGES_MAX_CHARS,
          })
        : { text: null };
      const replyId = await appendExternalExchange(c, {
        entryId: entry.id,
        userText: input.userMessage,
        reply: input.reply,
        source: "mcp",
      });
      await c.externalLinkRepository.setCursor(link.id, replyId);
      return { ok: true, newAppMessages: unseen.text };
    },
  };
  return [close, record];
}
