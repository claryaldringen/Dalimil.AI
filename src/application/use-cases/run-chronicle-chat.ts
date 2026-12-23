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
import type { StopOutcome } from "@/lib/turn-running";
import { listSections } from "@/lib/markdown-sections";
import { CHAT_MODEL_ID } from "@/lib/constants";
import {
  OFFER_CHOICES_TOOL,
  markStoppedTurn,
  withoutEmptyReplies,
} from "@/lib/chat-parts";
import { resolveWritingModelId } from "@/lib/ai-models";
import { withUsageScope } from "@/lib/usage-scope";
import { registry } from "@/infrastructure/ai/provider-registry";
import { webTools } from "@/infrastructure/ai/web-search";
import { describeTemplate } from "@/application/chronicle/template";
import { buildChronicleChatSystemPrompt } from "@/infrastructure/ai/prompts/chronicle-chat-system";
import { buildChronicleChatTools } from "@/application/chat/chronicle-chat-tools";
import { mergeIncomingMessage } from "@/application/chat/merge-incoming-message";
import { toModelMessages } from "@/application/chat/to-model-messages";
import { createUploadDescriber } from "@/application/chat/describe-uploads";
import { lacksMunicipalityCode } from "@/application/public-data/load-public-data";
import { publicSourcesForChat } from "@/application/chat/chat-public-sources";
import {
  createTurnRegistry,
  readToEnd,
  TurnInProgressError,
  type ChatTurn,
  type RunningTurn,
} from "@/application/chat/running-turns";
import { NotFoundError } from "@/domain/errors";
import type { ChronicleEntry, Municipality } from "@/domain/entities";

const MAX_AGENT_STEPS = 12;

const generateMessageId = createIdGenerator({ prefix: "msg", size: 16 });

export interface RunChronicleChatInput {
  entryId: string;
  userId: string;
  message: ChronicleUIMessage;
  /** Runs background work (the website crawl); by default detached. */
  scheduleBackground?: (task: () => Promise<void>) => void;
  /**
   * The turn took the message and stored it; runs before Dalimil answers
   * (the chat route marks a payment the chat goes on after). Not called for
   * a message the chat refuses.
   */
  onAccepted?: (message: ChronicleUIMessage) => Promise<void>;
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
 * The public sources the writer cannot get until the municipality has its IČO
 * or ČSÚ code, as "label: reason" – not the ČSÚ code while context discovery
 * may still find it.
 */
function unavailablePublicData(
  municipality: Municipality,
  year: number,
): string[] {
  return publicSourcesForChat(municipality, year)
    .filter((s) => !s.applies && lacksMunicipalityCode(s))
    .map((s) => `${s.label}: ${s.reason}`);
}

/** Whether Dalimil is answering in this chronicle's conversation now. */
export function isChronicleTurnRunning(entryId: string): boolean {
  return chronicleTurns.isRunning(entryId);
}

/**
 * Stops Dalimil's answer in this chronicle's conversation (the user's Stop);
 * what he said and did so far is kept. When he is not answering `messageId`,
 * its turn, if it begins in a few seconds, begins stopped (`StopOutcome`).
 */
export function stopChronicleTurn(
  entryId: string,
  messageId?: string,
): StopOutcome {
  return chronicleTurns.stop(entryId, messageId);
}

/**
 * Starts a turn. It runs to its end – and saves the conversation – whether
 * or not the page reads its stream; only `stopChronicleTurn` ends it early.
 * Every model call of the turn – its tools' and the background work they
 * start included – is recorded for the chronicle and the user.
 */
export async function runChronicleChat(
  container: Container,
  input: RunChronicleChatInput,
): Promise<ChatTurn> {
  const entry = await container.chronicleEntryRepository.findById(
    input.entryId,
  );
  if (!entry) throw new NotFoundError("ChronicleEntry", input.entryId);

  const turn = chronicleTurns.begin(entry.id, input.message.id);
  if (!turn) throw new TurnInProgressError();
  try {
    return await withUsageScope(
      {
        userId: input.userId,
        municipalityId: entry.municipalityId,
        chronicleEntryId: entry.id,
        purpose: "chat",
      },
      async () =>
        readToEnd(
          await startChronicleTurn(container, input, entry, turn),
          turn.end,
        ),
    );
  } catch (e) {
    turn.end();
    throw e;
  }
}

async function startChronicleTurn(
  container: Container,
  input: RunChronicleChatInput,
  entry: ChronicleEntry,
  turn: RunningTurn,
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
  await input.onAccepted?.(input.message);

  const styleReference = municipality.chronicleStyleText ?? undefined;
  const system = buildChronicleChatSystemPrompt({
    municipalityName: municipality.name,
    year: entry.year,
    period: entry.period,
    hasTemplate: Boolean(municipality.chronicleStyleText?.trim()),
    template: describeTemplate(
      municipality.chronicleStyleText,
      municipality.name,
    ),
    outline: listSections(entry.content ?? "").map(
      (s) => `${"#".repeat(s.level)} ${s.heading}`,
    ),
    municipalitySummary: municipality.context?.summary ?? null,
    websiteUrl: municipality.websiteUrl ?? null,
    unavailablePublicData: unavailablePublicData(municipality, entry.year),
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
        ...webTools(modelId),
      };
      const result = streamText({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        model: registry.languageModel(modelId as any),
        system,
        messages: await toModelMessages(messages, { tools, describeUploads }),
        tools,
        stopWhen: stepCountIs(MAX_AGENT_STEPS),
        // The turn's own signal: a closed page does not abort it.
        abortSignal: turn.signal,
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
    onFinish: async ({ messages: finished }) => {
      // Stopped before Dalimil said anything: the user's message is not
      // asked again by a page loaded later.
      const finalMessages = turn.signal.aborted
        ? markStoppedTurn(finished)
        : finished;
      try {
        await container.chronicleMessageRepository.saveMessages(
          entry.id,
          toStored(finalMessages),
          { removeIds: missingIds(messages, finalMessages) },
        );
      } catch (e) {
        console.error("[chronicle-chat] failed to save conversation", e);
      } finally {
        turn.end();
      }
    },
  });
}
