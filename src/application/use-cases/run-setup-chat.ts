/**
 * Runs one turn of the setup chat: the conversation in which a new user sets
 * up their municipality with Dalimil and creates the first chronicle. When the
 * chronicle is created, the conversation moves into that chronicle.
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
import { isHiddenMessage } from "@/lib/chat-parts";
import { SETUP_CLIENT_TOOLS, type SetupUIMessage } from "@/lib/setup-chat";
import { registry } from "@/infrastructure/ai/provider-registry";
import { buildSetupChatSystemPrompt } from "@/infrastructure/ai/prompts/setup-chat-system";
import {
  buildSetupChatTools,
  type SetupChatState,
} from "@/application/chat/setup-chat-tools";
import { mergeIncomingMessage } from "@/application/chat/merge-incoming-message";
import { toModelMessages } from "@/application/chat/to-model-messages";
import { createUploadDescriber } from "@/application/chat/describe-uploads";

export class SetupClosedError extends DomainError {
  constructor() {
    super("The municipality is already set up", "SETUP_CLOSED");
    this.name = "SetupClosedError";
  }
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
  abortSignal: AbortSignal;
  /** Runs work after the response (`after` from the route). */
  scheduleBackground: (task: () => Promise<void>) => void;
}

/** The user's stored setup conversation, in order. */
export async function loadSetupConversation(
  container: Pick<Container, "setupMessageRepository">,
  userId: string,
): Promise<SetupUIMessage[]> {
  const rows = await container.setupMessageRepository.findByUser(userId);
  return rows.map((r) => r.message as SetupUIMessage);
}

/**
 * Whether the user still sets up their municipality: they have none, or it
 * has no chronicle yet and they are in the middle of the setup conversation.
 * (An invited user joins a set-up municipality and never talks about setup.)
 */
export async function isSetupOpen(
  container: Pick<
    Container,
    | "chronicleEntryRepository"
    | "setupMessageRepository"
    | "municipalityMemberRepository"
  >,
  userId: string,
): Promise<boolean> {
  const ids =
    await container.municipalityMemberRepository.findMunicipalityIds(userId);
  if (ids.length === 0) return true;
  const chronicles = await Promise.all(
    ids.map((id) => container.chronicleEntryRepository.findByMunicipality(id)),
  );
  if (chronicles.some((list) => list.length > 0)) return false;
  const conversation =
    await container.setupMessageRepository.findByUser(userId);
  return conversation.length > 0;
}

function toStored(messages: SetupUIMessage[]) {
  return messages.map((m) => ({ id: m.id, role: m.role, message: m }));
}

function countUserMessages(messages: SetupUIMessage[]): number {
  return messages.filter((m) => m.role === "user" && !isHiddenMessage(m))
    .length;
}

export async function runSetupChat(
  container: Container,
  input: RunSetupChatInput,
): Promise<ReadableStream> {
  if (!isAiConfigured()) throw new AiNotConfiguredError();

  // The session token may predate the municipality created in this
  // conversation, so the database decides.
  const user = await container.userRepository.findById(input.userId);
  if (!user) throw new NotFoundError("User", input.userId);
  if (!(await isSetupOpen(container, user.id))) throw new SetupClosedError();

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

  const [municipalityId] =
    await container.municipalityMemberRepository.findMunicipalityIds(user.id);
  const municipality = municipalityId
    ? await container.municipalityRepository.findById(municipalityId)
    : null;
  const system = buildSetupChatSystemPrompt({
    currentYear: new Date().getFullYear(),
    municipality: municipality
      ? {
          name: municipality.name,
          district: municipality.district,
          websiteUrl: municipality.websiteUrl,
        }
      : null,
  });

  const state: SetupChatState = {
    municipalityId: municipality?.id ?? null,
    createdEntryId: null,
  };
  const describeUploads = createUploadDescriber(
    container,
    // Uploads exist only after the municipality is confirmed.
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
      const result = streamText({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        model: registry.languageModel(CHAT_MODEL_ID as any),
        system,
        messages: await toModelMessages(messages, { tools, describeUploads }),
        tools,
        stopWhen: stepCountIs(MAX_SETUP_STEPS),
        abortSignal: input.abortSignal,
        maxRetries: 2,
      });
      writer.merge(result.toUIMessageStream({ sendReasoning: false }));
    },
    onError: (error) => {
      console.error("[setup-chat]", error);
      return "Omlouvám se, něco se pokazilo. Zkuste to prosím znovu.";
    },
    onFinish: async ({ messages: finalMessages }) => {
      try {
        if (state.createdEntryId) {
          // The setup is over: the conversation continues in the chronicle.
          await container.chronicleMessageRepository.saveMessages(
            state.createdEntryId,
            toStored(finalMessages),
          );
          await container.setupMessageRepository.deleteByUser(user.id);
        } else {
          await container.setupMessageRepository.saveConversation(
            user.id,
            toStored(finalMessages),
          );
        }
      } catch (e) {
        console.error("[setup-chat] failed to save conversation", e);
      }
    },
  });
}
