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
import { OFFER_CHOICES_TOOL, withoutEmptyReplies } from "@/lib/chat-parts";
import { resolveWritingModelId } from "@/lib/ai-models";
import { registry } from "@/infrastructure/ai/provider-registry";
import { webSearchTools } from "@/infrastructure/ai/web-search";
import {
  describeTemplate,
  summarizeStyle,
} from "@/application/chronicle/template";
import { buildChronicleChatSystemPrompt } from "@/infrastructure/ai/prompts/chronicle-chat-system";
import { buildChronicleChatTools } from "@/application/chat/chronicle-chat-tools";
import { mergeIncomingMessage } from "@/application/chat/merge-incoming-message";
import { toModelMessages } from "@/application/chat/to-model-messages";
import { createUploadDescriber } from "@/application/chat/describe-uploads";
import {
  findMissingPublicSources,
  PUBLIC_SOURCE_LABELS,
} from "@/application/use-cases/chronicle-sources";
import {
  createTurnRegistry,
  TurnInProgressError,
} from "@/application/chat/running-turns";
import { NotFoundError } from "@/domain/errors";
import type { ChronicleEntry } from "@/domain/entities";

const MAX_AGENT_STEPS = 12;

const generateMessageId = createIdGenerator({ prefix: "msg", size: 16 });

export interface RunChronicleChatInput {
  entryId: string;
  userId: string;
  message: ChronicleUIMessage;
  abortSignal: AbortSignal;
  /** Runs background work (the website crawl); by default detached. */
  scheduleBackground?: (task: () => Promise<void>) => void;
}

/** Stored conversation of a chronicle, in order. */
export async function loadChronicleConversation(
  container: Pick<Container, "chronicleMessageRepository">,
  entryId: string,
): Promise<ChronicleUIMessage[]> {
  const rows = await container.chronicleMessageRepository.findByEntry(entryId);
  return withoutEmptyReplies(rows.map((r) => r.message as ChronicleUIMessage));
}

function toStored(messages: ChronicleUIMessage[]) {
  return withoutEmptyReplies(messages).map((m) => ({
    id: m.id,
    role: m.role,
    message: m,
  }));
}

/** Ids of `before` that `after` no longer contains. */
function missingIds(
  before: ChronicleUIMessage[],
  after: ChronicleUIMessage[],
): string[] {
  const kept = new Set(after.map((m) => m.id));
  return before.filter((m) => !kept.has(m.id)).map((m) => m.id);
}

const chronicleTurns = createTurnRegistry();

/**
 * The public data sources the year has nothing from yet, by their labels;
 * an error only costs the hint.
 */
async function missingPublicDataLabels(
  container: Container,
  municipalityId: string,
  year: number,
): Promise<string[]> {
  try {
    const missing = await findMissingPublicSources(
      container,
      municipalityId,
      year,
    );
    return missing.map((source) => PUBLIC_SOURCE_LABELS[source]);
  } catch (e) {
    console.error("[chronicle-chat] missing public data unknown", e);
    return [];
  }
}

/** Whether Dalimil is answering in this chronicle's conversation now. */
export function isChronicleTurnRunning(entryId: string): boolean {
  return chronicleTurns.isRunning(entryId);
}

export async function runChronicleChat(
  container: Container,
  input: RunChronicleChatInput,
): Promise<ReadableStream> {
  const entry = await container.chronicleEntryRepository.findById(
    input.entryId,
  );
  if (!entry) throw new NotFoundError("ChronicleEntry", input.entryId);

  const endTurn = chronicleTurns.begin(entry.id);
  if (!endTurn) throw new TurnInProgressError();
  try {
    return await startChronicleTurn(container, input, entry, endTurn);
  } catch (e) {
    endTurn();
    throw e;
  }
}

async function startChronicleTurn(
  container: Container,
  input: RunChronicleChatInput,
  entry: ChronicleEntry,
  endTurn: () => void,
): Promise<ReadableStream> {
  const municipalityId = entry.municipalityId;
  const municipality =
    await container.municipalityRepository.findById(municipalityId);
  if (!municipality) throw new NotFoundError("Municipality", municipalityId);

  const history = await loadChronicleConversation(container, entry.id);
  const messages = mergeIncomingMessage(history, input.message, {
    // Choice cards are answered in the browser.
    clientTools: [OFFER_CHOICES_TOOL],
  });

  // Persist the user's message right away so it survives a failed turn.
  // A retried user message drops its old answer (missing from `messages`).
  await container.chronicleMessageRepository.saveMessages(
    entry.id,
    toStored(messages),
    { removeIds: missingIds(history, messages) },
  );

  const styleReference = municipality.chronicleStyleText ?? undefined;
  const missingPublicData = await missingPublicDataLabels(
    container,
    municipalityId,
    entry.year,
  );
  const system = buildChronicleChatSystemPrompt({
    municipalityName: municipality.name,
    year: entry.year,
    period: entry.period,
    template: describeTemplate(municipality.chronicleStyleText),
    style: summarizeStyle(municipality.chronicleStyleText),
    outline: listSections(entry.content ?? "").map(
      (s) => `${"#".repeat(s.level)} ${s.heading}`,
    ),
    municipalitySummary: municipality.context?.summary ?? null,
    websiteUrl: municipality.websiteUrl ?? null,
    missingPublicData,
  });
  const modelId = CHAT_MODEL_ID;
  const describeUploads = createUploadDescriber(container, municipalityId);

  return createUIMessageStream<ChronicleUIMessage>({
    originalMessages: messages,
    generateId: generateMessageId,
    execute: async ({ writer }) => {
      const tools = {
        ...buildChronicleChatTools({
          entryId: entry.id,
          municipalityId,
          userId: input.userId,
          year: entry.year,
          period: entry.period,
          writingModelId: resolveWritingModelId(municipality.aiModelId),
          municipalityName: municipality.name,
          styleReference,
          municipalityContext: municipality.context?.summary ?? null,
          container,
          writer,
          scheduleBackground: input.scheduleBackground,
        }),
        ...webSearchTools(modelId),
      };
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
      } finally {
        endTurn();
      }
    },
  });
}
