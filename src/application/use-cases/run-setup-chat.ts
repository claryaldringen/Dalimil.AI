/**
 * Runs one turn of the new-chronicle conversation (internally "setup"): Dalimil
 * settles the municipality and the year with the user and creates the
 * chronicle. The municipality settled so far lives in the user's draft. When
 * the chronicle is created, the conversation moves into it.
 */

import {
  createIdGenerator,
  createUIMessageStream,
  stepCountIs,
  streamText,
} from "ai";
import type { Container } from "@/container";
import { DomainError, NotFoundError } from "@/domain/errors";
import { CHAT_MODEL_ID } from "@/lib/constants";
import { isAiConfigured } from "@/lib/ai-models";
import { withUsageScope } from "@/lib/usage-scope";
import {
  isHiddenMessage,
  markStoppedTurn,
  withoutEmptyReplies,
} from "@/lib/chat-parts";
import { SETUP_CLIENT_TOOLS, type SetupUIMessage } from "@/lib/setup-chat";
import type { StopOutcome } from "@/lib/turn-running";
import { registry } from "@/infrastructure/ai/provider-registry";
import { buildSetupChatSystemPrompt } from "@/infrastructure/ai/prompts/setup-chat-system";
import {
  buildSetupChatTools,
  type SetupChatState,
} from "@/application/chat/setup-chat-tools";
import { mergeIncomingMessage } from "@/application/chat/merge-incoming-message";
import { toModelMessages } from "@/application/chat/to-model-messages";
import { createUploadDescriber } from "@/application/chat/describe-uploads";
import {
  createTurnRegistry,
  readToEnd,
  TurnInProgressError,
  type ChatTurn,
  type RunningTurn,
} from "@/application/chat/running-turns";
import { listMunicipalities } from "./list-municipalities";

/**
 * The municipality settled in the user's draft. One the user is no longer a
 * member of is dropped, so Dalimil asks again.
 */
async function settledMunicipalityId(
  container: Pick<
    Container,
    "chronicleDraftRepository" | "municipalityMemberRepository"
  >,
  userId: string,
): Promise<string | null> {
  const draft = await container.chronicleDraftRepository.get(userId);
  const id = draft?.municipalityId ?? null;
  if (!id) return null;
  if (await container.municipalityMemberRepository.isMember(userId, id)) {
    return id;
  }
  await container.chronicleDraftRepository.setMunicipality(userId, null);
  return null;
}

export class SetupLimitError extends DomainError {
  constructor() {
    super("The setup conversation is too long", "SETUP_LIMIT");
    this.name = "SetupLimitError";
  }
}

export class AiNotConfiguredError extends DomainError {
  constructor() {
    super("No AI provider is configured", "AI_NOT_CONFIGURED");
    this.name = "AiNotConfiguredError";
  }
}

/** User messages a setup conversation may have; hidden triggers do not count. */
export const MAX_SETUP_USER_MESSAGES = 40;
export const MAX_SETUP_STEPS = 8;

const generateMessageId = createIdGenerator({ prefix: "msg", size: 16 });

export interface RunSetupChatInput {
  userId: string;
  message: SetupUIMessage;
  /** Runs background work that outlives the response (the route keeps it alive). */
  scheduleBackground: (task: () => Promise<void>) => void;
}

/** The user's new-chronicle conversation being answered, by user id. */
const setupTurns = createTurnRegistry();

/** The chronicle a turn moved the conversation into, and the turn's message. */
export interface ConversationMove {
  entryId: string;
  messageId: string;
}

/**
 * The chronicle the user's last turn moved the conversation into (created or
 * opened), by user id, until the next turn begins: a page that waited for
 * that turn goes there. It names the turn's message, so a page whose own
 * message never reached the server does not follow an earlier turn. Per
 * server process, like the running turns.
 */
const movedTo = new Map<string, ConversationMove>();

/** Whether Dalimil is answering in the user's new-chronicle conversation. */
export function isSetupTurnRunning(userId: string): boolean {
  return setupTurns.isRunning(userId);
}

/** Where the user's last turn moved the conversation; null when it did not. */
export function setupConversationMovedTo(
  userId: string,
): ConversationMove | null {
  return movedTo.get(userId) ?? null;
}

/**
 * Stops Dalimil's answer in the user's new-chronicle conversation (the
 * user's Stop); what he said and did so far is kept. When he is not
 * answering `messageId`, its turn, if it begins in a few seconds, begins
 * stopped (`StopOutcome`).
 */
export function stopSetupTurn(userId: string, messageId?: string): StopOutcome {
  return setupTurns.stop(userId, messageId);
}

/** The user's stored setup conversation, in order. */
export async function loadSetupConversation(
  container: Pick<Container, "setupMessageRepository">,
  userId: string,
): Promise<SetupUIMessage[]> {
  const rows = await container.setupMessageRepository.findByUser(userId);
  return withoutEmptyReplies(rows.map((r) => r.message as SetupUIMessage));
}

function toStored(messages: SetupUIMessage[]) {
  return withoutEmptyReplies(messages).map((m) => ({
    id: m.id,
    role: m.role,
    message: m,
  }));
}

function countUserMessages(messages: SetupUIMessage[]): number {
  return messages.filter((m) => m.role === "user" && !isHiddenMessage(m))
    .length;
}

/**
 * Starts a turn. It runs to its end – and saves the conversation – whether
 * or not the page reads its stream; only `stopSetupTurn` ends it early. One
 * turn at a time: a second one could create the chronicle twice.
 */
export async function runSetupChat(
  container: Container,
  input: RunSetupChatInput,
): Promise<ChatTurn> {
  if (!isAiConfigured()) throw new AiNotConfiguredError();

  const user = await container.userRepository.findById(input.userId);
  if (!user) throw new NotFoundError("User", input.userId);

  const turn = setupTurns.begin(user.id, input.message.id);
  if (!turn) throw new TurnInProgressError();
  movedTo.delete(user.id);
  try {
    // Before the chronicle exists, the turn's model calls are the user's
    // (and the draft municipality's, see startSetupTurn), no chronicle's.
    return await withUsageScope(
      {
        userId: user.id,
        municipalityId: null,
        chronicleEntryId: null,
        purpose: "setup-chat",
      },
      async () =>
        readToEnd(await startSetupTurn(container, input, user, turn), turn.end),
    );
  } catch (e) {
    turn.end();
    throw e;
  }
}

async function startSetupTurn(
  container: Container,
  input: RunSetupChatInput,
  user: { id: string },
  turn: RunningTurn,
): Promise<ReadableStream> {
  const history = await loadSetupConversation(container, user.id);
  const messages = mergeIncomingMessage(history, input.message, {
    clientTools: SETUP_CLIENT_TOOLS,
  });
  if (countUserMessages(messages) > MAX_SETUP_USER_MESSAGES) {
    throw new SetupLimitError();
  }

  // Persist the user's message right away so it survives a failed turn.
  await container.setupMessageRepository.saveConversation(
    user.id,
    toStored(messages),
  );

  const municipalityId = await settledMunicipalityId(container, user.id);
  const [municipalities, settled] = await Promise.all([
    listMunicipalities(container, user.id),
    municipalityId
      ? container.municipalityRepository.findById(municipalityId)
      : null,
  ]);
  const existingYears = settled
    ? (await container.chronicleEntryRepository.findByMunicipality(settled.id))
        .filter((e) => !e.period)
        .map((e) => e.year)
        .sort((a, b) => b - a)
    : [];
  const system = buildSetupChatSystemPrompt({
    currentYear: new Date().getFullYear(),
    municipalities,
    settled: settled
      ? {
          id: settled.id,
          name: settled.name,
          district: settled.district,
          websiteUrl: settled.websiteUrl,
          existingYears,
        }
      : null,
  });

  const state: SetupChatState = {
    municipalityId: settled?.id ?? null,
    createdEntryId: null,
    openedEntryId: null,
  };
  const describeUploads = createUploadDescriber(
    container,
    // Uploads exist only once the municipality is settled.
    state.municipalityId ?? "",
  );

  return createUIMessageStream<SetupUIMessage>({
    originalMessages: messages,
    generateId: generateMessageId,
    execute: async ({ writer }) => {
      const tools = buildSetupChatTools({
        userId: user.id,
        state,
        container,
        writer,
        scheduleBackground: input.scheduleBackground,
      });
      const modelMessages = await toModelMessages(messages, {
        tools,
        describeUploads,
      });
      // The draft's municipality, when the user has settled on one; its
      // tools run inside, and so does the background work they start.
      const result = withUsageScope(
        { municipalityId: state.municipalityId },
        () =>
          streamText({
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            model: registry.languageModel(CHAT_MODEL_ID as any),
            system,
            messages: modelMessages,
            tools,
            stopWhen: stepCountIs(MAX_SETUP_STEPS),
            // The turn's own signal: a closed page does not abort it.
            abortSignal: turn.signal,
            maxRetries: 2,
          }),
      );
      writer.merge(result.toUIMessageStream({ sendReasoning: false }));
    },
    onError: (error) => {
      console.error("[setup-chat]", error);
      return "Omlouvám se, něco se pokazilo. Zkuste to prosím znovu.";
    },
    onFinish: async ({ messages: finished }) => {
      // Stopped before Dalimil said anything: the user's message is not
      // asked again by a page loaded later.
      const finalMessages = turn.signal.aborted
        ? markStoppedTurn(finished)
        : finished;
      try {
        if (state.createdEntryId) {
          // The draft is done: the conversation continues in the chronicle.
          await container.chronicleMessageRepository.saveMessages(
            state.createdEntryId,
            toStored(finalMessages),
          );
          await container.setupMessageRepository.deleteByUser(user.id);
          await container.chronicleDraftRepository.clear(user.id);
          movedTo.set(user.id, {
            entryId: state.createdEntryId,
            messageId: input.message.id,
          });
        } else if (state.openedEntryId) {
          // The user went to a chronicle that exists; the next "Nová
          // kronika" starts afresh.
          await container.setupMessageRepository.deleteByUser(user.id);
          await container.chronicleDraftRepository.clear(user.id);
          movedTo.set(user.id, {
            entryId: state.openedEntryId,
            messageId: input.message.id,
          });
        } else {
          await container.setupMessageRepository.saveConversation(
            user.id,
            toStored(finalMessages),
          );
        }
      } catch (e) {
        console.error("[setup-chat] failed to save conversation", e);
      } finally {
        turn.end();
      }
    },
  });
}
