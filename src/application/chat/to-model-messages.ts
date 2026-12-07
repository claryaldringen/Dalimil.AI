/**
 * Converts a stored chat conversation into model input.
 *
 * - Attachments and triggers become short text notes (file contents never go
 *   into the history; the model reads them on demand with `readUpload`).
 * - Tool parts of tools this chat does not have are dropped, so a setup
 *   conversation moved into a chronicle still converts cleanly.
 * - Unfinished tool calls in earlier messages are dropped (a call without a
 *   result breaks the model input); only the last message may wait for one.
 */

import {
  convertToModelMessages,
  type ModelMessage,
  type ToolSet,
  type UIMessage,
} from "ai";
import type { AttachmentRef, ChatTrigger } from "@/lib/chat-parts";

type AnyPart = { type: string; data?: unknown };

const KICKOFF_TEXT =
  "[The user has just opened Dalimil. Greet them and begin.]";
const UPLOADS_DONE_TEXT = "[These files have finished processing:]";

function uploadIdsIn(messages: UIMessage[]): string[] {
  const ids: string[] = [];
  for (const message of messages) {
    for (const part of message.parts as AnyPart[]) {
      if (part.type === "data-attachments") {
        const files = (part.data as { files?: AttachmentRef[] })?.files ?? [];
        ids.push(...files.map((f) => f.uploadId));
      } else if (part.type === "data-trigger") {
        const trigger = part.data as ChatTrigger;
        if (trigger?.kind === "uploads-processed") {
          ids.push(...trigger.uploadIds);
        }
      }
    }
  }
  return ids;
}

const FINISHED_TOOL_STATES = new Set([
  "output-available",
  "output-error",
  "output-denied",
]);

function keepPart(
  part: AnyPart & { state?: string },
  tools: ToolSet,
  isLast: boolean,
): boolean {
  if (part.type.startsWith("tool-")) {
    if (!(part.type.slice(5) in tools)) return false;
    return isLast || FINISHED_TOOL_STATES.has(part.state ?? "");
  }
  if (part.type === "dynamic-tool") return false;
  return true;
}

function hasContent(message: UIMessage): boolean {
  return message.parts.some((p) => p.type !== "step-start");
}

export async function toModelMessages(
  messages: UIMessage[],
  options: {
    tools: ToolSet;
    describeUploads: (ids: string[]) => Promise<Map<string, string>>;
  },
): Promise<ModelMessage[]> {
  const ids = uploadIdsIn(messages);
  const notes = ids.length
    ? await options.describeUploads(ids)
    : new Map<string, string>();
  const note = (id: string) =>
    notes.get(id) ?? `Attachment (upload ${id}): not available`;

  const filtered = messages
    .map((m, i) => ({
      ...m,
      parts: (m.parts as AnyPart[]).filter((p) =>
        keepPart(p, options.tools, i === messages.length - 1),
      ) as UIMessage["parts"],
    }))
    .filter(hasContent);

  return convertToModelMessages(filtered, {
    tools: options.tools,
    ignoreIncompleteToolCalls: true,
    convertDataPart: (part) => {
      const { type, data } = part as AnyPart;
      if (type === "data-attachments") {
        const files = (data as { files?: AttachmentRef[] })?.files ?? [];
        if (!files.length) return undefined;
        return {
          type: "text",
          text: files.map((f) => note(f.uploadId)).join("\n"),
        };
      }
      if (type === "data-trigger") {
        const trigger = data as ChatTrigger;
        if (trigger?.kind === "kickoff") {
          return { type: "text", text: KICKOFF_TEXT };
        }
        if (trigger?.kind === "uploads-processed") {
          return {
            type: "text",
            text: [UPLOADS_DONE_TEXT, ...trigger.uploadIds.map(note)].join(
              "\n",
            ),
          };
        }
      }
      return undefined;
    },
  });
}
