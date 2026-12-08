/**
 * Runs one turn of the chronicle chat: loads the stored conversation, appends
 * the user's message, streams the agent's answer (with tools) and persists the
 * whole conversation when the turn finishes.
 */

import {
  createIdGenerator,
  createUIMessageStream,
  stepCountIs,
  streamText,
} from "ai";
import type { Container } from "@/container";
import type { ChronicleUIMessage } from "@/lib/chronicle-chat";
import { listSections } from "@/lib/markdown-sections";
import { CHAT_MODEL_ID } from "@/lib/constants";
import { resolveWritingModelId } from "@/lib/ai-models";
import { registry } from "@/infrastructure/ai/provider-registry";
import { resolveSections } from "@/infrastructure/ai/prompts/chronicle-draft";
import { buildChronicleChatSystemPrompt } from "@/infrastructure/ai/prompts/chronicle-chat-system";
import { buildChronicleChatTools } from "@/application/chat/chronicle-chat-tools";
import { mergeIncomingMessage } from "@/application/chat/merge-incoming-message";
import { toModelMessages } from "@/application/chat/to-model-messages";
import { createUploadDescriber } from "@/application/chat/describe-uploads";
import { NotFoundError } from "@/domain/errors";

const MAX_AGENT_STEPS = 12;

const generateMessageId = createIdGenerator({ prefix: "msg", size: 16 });

export interface RunChronicleChatInput {
  entryId: string;
  municipalityId: string;
  userId: string;
  message: ChronicleUIMessage;
  abortSignal: AbortSignal;
}

/** Stored conversation of a chronicle, in order. */
export async function loadChronicleConversation(
  container: Pick<Container, "chronicleMessageRepository">,
  entryId: string,
): Promise<ChronicleUIMessage[]> {
  const rows = await container.chronicleMessageRepository.findByEntry(entryId);
  return rows.map((r) => r.message as ChronicleUIMessage);
}

/** Makes sure the chronicle has a preparation row (used as curator cache). */
async function ensurePreparation(
  container: Container,
  entry: {
    id: string;
    municipalityId: string;
    year: number;
    preparationId?: string | null;
  },
  userId: string,
): Promise<string> {
  if (entry.preparationId) return entry.preparationId;
  const prep = await container.chroniclePreparationRepository.create({
    municipalityId: entry.municipalityId,
    year: entry.year,
    userId,
    sectionCoverage: null,
    chatHistory: null,
    curatedData: null,
    status: "in_progress",
  });
  await container.chronicleEntryRepository.update(entry.id, {
    preparationId: prep.id,
  });
  return prep.id;
}

function toStored(messages: ChronicleUIMessage[]) {
  return messages.map((m) => ({ id: m.id, role: m.role, message: m }));
}

/** Ids of `before` that `after` no longer contains. */
function missingIds(
  before: ChronicleUIMessage[],
  after: ChronicleUIMessage[],
): string[] {
  const kept = new Set(after.map((m) => m.id));
  return before.filter((m) => !kept.has(m.id)).map((m) => m.id);
}

export async function runChronicleChat(
  container: Container,
  input: RunChronicleChatInput,
): Promise<ReadableStream> {
  const entry = await container.chronicleEntryRepository.findById(
    input.entryId,
  );
  if (!entry || entry.municipalityId !== input.municipalityId) {
    throw new NotFoundError("ChronicleEntry", input.entryId);
  }
  const municipality = await container.municipalityRepository.findById(
    input.municipalityId,
  );
  if (!municipality)
    throw new NotFoundError("Municipality", input.municipalityId);

  const preparationId = await ensurePreparation(container, entry, input.userId);

  const history = await loadChronicleConversation(container, entry.id);
  const messages = mergeIncomingMessage(history, input.message, {
    clientTools: [],
  });

  // Persist the user's message right away so it survives a failed turn.
  // A retried user message drops its old answer (missing from `messages`).
  await container.chronicleMessageRepository.saveMessages(
    entry.id,
    toStored(messages),
    { removeIds: missingIds(history, messages) },
  );

  const styleReference = municipality.chronicleStyleText ?? undefined;
  const system = buildChronicleChatSystemPrompt({
    municipalityName: municipality.name,
    year: entry.year,
    period: entry.period,
    sections: resolveSections(styleReference),
    outline: listSections(entry.content ?? "").map(
      (s) => `${"#".repeat(s.level)} ${s.heading}`,
    ),
    styleReference,
    municipalitySummary: municipality.context?.summary ?? null,
  });
  const modelId = CHAT_MODEL_ID;
  const describeUploads = createUploadDescriber(
    container,
    input.municipalityId,
  );

  return createUIMessageStream<ChronicleUIMessage>({
    originalMessages: messages,
    generateId: generateMessageId,
    execute: async ({ writer }) => {
      const tools = buildChronicleChatTools({
        entryId: entry.id,
        municipalityId: input.municipalityId,
        userId: input.userId,
        year: entry.year,
        period: entry.period,
        preparationId,
        writingModelId: resolveWritingModelId(municipality.aiModelId),
        municipalityName: municipality.name,
        styleReference,
        municipalityContext: municipality.context?.summary ?? null,
        container,
        writer,
      });
      const result = streamText({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        model: registry.languageModel(modelId as any),
        system,
        messages: await toModelMessages(messages, { tools, describeUploads }),
        tools,
        stopWhen: stepCountIs(MAX_AGENT_STEPS),
        abortSignal: input.abortSignal,
        maxRetries: 2,
      });
      writer.merge(result.toUIMessageStream({ sendReasoning: false }));
    },
    onError: (error) => {
      console.error("[chronicle-chat]", error);
      return error instanceof Error
        ? `Omlouvám se, něco se pokazilo: ${error.message}`
        : "Omlouvám se, něco se pokazilo.";
    },
    onFinish: async ({ messages: finalMessages }) => {
      try {
        await container.chronicleMessageRepository.saveMessages(
          entry.id,
          toStored(finalMessages),
          { removeIds: missingIds(messages, finalMessages) },
        );
      } catch (e) {
        console.error("[chronicle-chat] failed to save conversation", e);
      }
    },
  });
}
