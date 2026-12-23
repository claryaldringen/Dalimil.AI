"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useChat } from "@ai-sdk/react";
import {
  DefaultChatTransport,
  getToolName,
  isToolUIPart,
  type UIMessage,
} from "ai";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle,
  ArrowUp,
  Check,
  CreditCard,
  Loader2,
  Paperclip,
  RotateCcw,
  Square,
  Terminal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ACCEPT_ATTRIBUTE,
  MAX_FILE_SIZE,
} from "@/application/validators/upload";
import {
  isHiddenMessage,
  MAX_USER_TEXT_CHARS,
  OFFER_CHOICES_TOOL,
  type AttachmentRef,
  type ChatTrigger,
  type OfferChoicesInput,
  type OfferChoicesOutput,
  messageText,
  replyBrokeOff,
  storedGotFurther,
  waitsForUser,
} from "@/lib/chat-parts";
import {
  EXTERNAL_SOURCE_LABELS,
  isPaymentRequired,
  lastPaymentRequired,
  type ChronicleMessageMetadata,
  type PaymentRequired,
} from "@/lib/chronicle-chat";
import { AttachmentTile, type TileState } from "./attachment-tile";
import { attachmentsOf, uploadsReadyTrigger } from "./attachments";
import { useUploadStatuses, type UploadInfo } from "./use-upload-statuses";
import {
  replyStoppedAfterStep,
  shouldSendAutomatically,
} from "@/lib/chat-continuation";
import { PENDING_STOP_MS, type StopOutcome } from "@/lib/turn-running";
import {
  CHAT_LOAD_FAILED,
  chatErrorText,
  paymentRequiredOf,
  turnMayRunOn,
} from "./chat-error";
import { ChoiceCard } from "./choice-card";
import { ActivityTrail } from "./activity-trail";
import {
  activityOf,
  hostOf,
  mergeActivity,
  type ActivityEvent,
  type ActivityItem,
} from "@/lib/activity";

export interface ToolLabel {
  running: string;
  done: string;
  /** Shown when the tool reports a failure (default: "{done} – nepovedlo se"). */
  failed?: string;
  /** Shown when the tool waited for a payment instead of running. */
  paymentRequired?: string;
}

/** A tool the user confirms with buttons before it runs on the server. */
export interface ApprovalConfig {
  /** Card heading built from the tool input, e.g. "Kaliště, okres Pelhřimov". */
  title: (input: unknown) => string;
  approveLabel: string;
  denyLabel: string;
  /** Reason passed to the model when the user declines. */
  denyReason: string;
  /** Shown on the card after the user declined. */
  deniedText: string;
}

export interface ChatPanelProps {
  /**
   * Chat endpoint; also identifies the conversation. `${api}/stop` stops
   * Dalimil's turn on the server, where it runs on without the page.
   */
  api: string;
  initialMessages: UIMessage[];
  /** Files can be attached (off until the user has a municipality). */
  uploadsEnabled: boolean;
  /** The municipality the attached files belong to. */
  uploadMunicipalityId?: string | null;
  /** The chronicle year the attached files are read for. */
  uploadYear?: number | null;
  /** The chronicle the files are attached in (reading them is its cost). */
  uploadChronicleId?: string | null;
  toolLabels: Record<string, ToolLabel>;
  /** Shown while the conversation has no visible message (without kickoff). */
  emptyState?: ReactNode;
  /** Prompts offered under the empty state. */
  suggestions?: string[];
  /** Send a hidden kickoff once when the conversation is empty. */
  kickoff?: boolean;
  /** A hidden trigger to send once on mount (e.g. a chronicle just created). */
  startWith?: ChatTrigger | null;
  /**
   * Something the conversation waits for outside the chat: while `active`
   * holds for the messages and no turn runs, `ready` is asked every
   * `intervalMs` (and once right away); when it says yes, `trigger` is sent.
   */
  watch?: {
    active: (messages: UIMessage[]) => boolean;
    ready: () => Promise<boolean>;
    trigger: ChatTrigger;
    intervalMs: number;
  };
  /** Tools answered in the browser via `onClientToolCall`. */
  clientTools?: readonly string[];
  approvals?: Record<string, ApprovalConfig>;
  onData?: (part: { type: string; data: unknown }) => void;
  /**
   * A turn ended in this page. `completed` is false after an error or Stop:
   * the turn may still be winding down on the server, and what it did (a
   * chronicle founded, the conversation moved) may not be stored yet.
   */
  onTurnFinished?: (turn: { completed: boolean }) => void;
  onClientToolCall?: (toolName: string, input: unknown) => Promise<unknown>;
  footnote?: string;
  /**
   * Loads the stored conversation again, and whether Dalimil is still
   * answering on the server; called when the window gets focus while no
   * turn is running, to show messages written elsewhere (Claude Code), and
   * while waiting for a turn that runs on without the page: one begun before
   * the page opened, one whose answer the page lost (the connection dropped)
   * and one still answering when the page sent a message (409). Without it
   * the page cannot wait and shows those errors.
   */
  reloadMessages?: () => Promise<LoadedConversation | null>;
  /**
   * Dalimil is still answering the last message on the server (the page was
   * left or reloaded mid-turn): wait for his reply instead of asking again.
   */
  turnRunning?: boolean;
  /**
   * A turn the page waited for moved the conversation into a chronicle
   * (`movedTo` of `reloadMessages`): go there.
   */
  onConversationMoved?: (entryId: string) => void;
  /**
   * A turn the page waited for has ended and the page shows what it stored.
   * What else it changed (the chronicle text) never reached this page.
   */
  onTurnSettled?: () => void;
  /**
   * The chronicle has to be paid first: a turn ended here on writing that
   * waited for a payment, or the chat refused a message (402). With this
   * set, a refused message is no error: it goes back into the box, as after
   * Stop – once a turn still running on the server has ended and the page
   * shows what it stored –, and the triggers the chat sends on its own wait
   * until the conversation goes on.
   */
  onPaymentRequired?: (payment: PaymentRequired) => void;
  /** Shown under the conversation (the payment card). */
  afterMessages?: ReactNode;
  /**
   * A hidden trigger to send once Dalimil is free – no turn runs and no
   * question waits for the user's answer –, as `watch` sends its trigger.
   * Each `id` is sent once.
   */
  sendTrigger?: { id: string; trigger: ChatTrigger } | null;
}

/** The stored conversation, as `reloadMessages` loads it. */
export interface LoadedConversation {
  messages: UIMessage[];
  turnRunning?: boolean;
  /**
   * The chronicle the last turn moved the conversation into, and that turn's
   * message: the page follows only a turn of a message it has.
   */
  movedTo?: { entryId: string; messageId: string } | null;
}

/** How often a page opened mid-turn asks whether the turn has ended. */
export const TURN_POLL_MS = 3000;
/** A stopped turn winds down in a moment: the first ask comes this soon. */
export const STOPPED_TURN_CHECK_MS = 300;
/**
 * Loads of the conversation that may fail in a row (offline, signed out)
 * before the page stops asking and offers "Zkusit znovu".
 */
export const MAX_FAILED_LOADS = 5;

/** A file attached to the message being written, not sent yet. */
interface PendingFile {
  localId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  uploadId: string | null;
  /** Upload request state; after it succeeds the server status is used. */
  state: "uploading" | "failed" | "uploaded";
  error: string | null;
}

/** Where a chat keeps the files attached but not sent yet. */
const unsentFilesKey = (api: string) => `dalimil:unsent-files:${api}`;

/** Files attached in this tab and not sent, kept over a reload. */
function readUnsentFiles(api: string): PendingFile[] {
  try {
    const saved = JSON.parse(
      sessionStorage.getItem(unsentFilesKey(api)) ?? "[]",
    ) as PendingFile[];
    return Array.isArray(saved) ? saved.filter((p) => p.uploadId) : [];
  } catch {
    return [];
  }
}

function writeUnsentFiles(api: string, pending: PendingFile[]): void {
  const uploaded = pending.filter(
    (p) => p.uploadId !== null && p.state === "uploaded",
  );
  try {
    if (uploaded.length === 0) sessionStorage.removeItem(unsentFilesKey(api));
    else sessionStorage.setItem(unsentFilesKey(api), JSON.stringify(uploaded));
  } catch {
    // Storage full or blocked: the files just do not survive a reload.
  }
}

function tileState(
  uploadId: string | null,
  infos: Record<string, UploadInfo>,
): TileState {
  if (!uploadId) return "uploading";
  return infos[uploadId]?.status ?? "processing";
}

type MessagePart = UIMessage["parts"][number];

type ToolPart = Extract<MessagePart, { toolCallId: string }>;

function toolFailed(part: ToolPart): boolean {
  if (part.state === "output-error") return true;
  if (part.state !== "output-available") return false;
  const output = part.output as
    | { ok?: boolean; success?: boolean; error?: unknown }
    | undefined;
  return (
    output?.ok === false ||
    output?.success === false ||
    (output?.ok === undefined && typeof output?.error === "string")
  );
}

function StatusLine({
  icon,
  text,
}: {
  icon: "running" | "done" | "failed" | "payment" | "none";
  text: string;
}) {
  return (
    <div className="flex items-center gap-2">
      {icon === "running" && (
        <Loader2 className="text-primary size-4 animate-spin" />
      )}
      {icon === "payment" && <CreditCard className="size-4" />}
      {icon === "failed" && <AlertTriangle className="size-4 text-amber-600" />}
      {icon === "done" && <Check className="size-4 text-emerald-700" />}
      <span>{text}</span>
    </div>
  );
}

const FINISHED_STATES = new Set([
  "output-available",
  "output-error",
  "output-denied",
]);

/**
 * Whether the end of the reply already shows that Dalimil is working: text
 * that is being written or a step that runs with its own label. Otherwise
 * (between steps, before the first word) the chat says he thinks.
 */
function replyShowsProgress(message: UIMessage | undefined): boolean {
  if (message?.role !== "assistant") return false;
  const last = message.parts.findLast(
    (p) => p.type !== "step-start" && !p.type.startsWith("data-"),
  );
  if (!last) return false;
  if (last.type === "text") return last.state === "streaming";
  if (isToolUIPart(last)) return !FINISHED_STATES.has(last.state);
  return false;
}

/** A search tool's labels with what it looks for, e.g. "Hledáno na internetu: „…“". */
/** Tools that read one page: their label names the page's site. */
const PAGE_TOOLS = new Set(["webFetch", "extractFromUrl"]);

/** A tool's label with what it looks for: the words, or the page's site. */
function withQuery(name: string, labels: ToolLabel, input: unknown): ToolLabel {
  const { query, url } = (input ?? {}) as { query?: unknown; url?: unknown };
  const what =
    typeof query === "string" && query.trim()
      ? `„${query.trim()}“`
      : PAGE_TOOLS.has(name) && typeof url === "string" && url.trim()
        ? hostOf(url.trim())
        : null;
  if (!what) return labels;
  return {
    ...labels,
    running: `${labels.running.replace(/…$/, "")}: ${what}…`,
    done: `${labels.done}: ${what}`,
  };
}

function ToolStatus({
  part,
  labels: allLabels,
  approval,
  live,
  inLastMessage,
  onApprovalResponse,
}: {
  part: ToolPart;
  labels: Record<string, ToolLabel>;
  approval?: ApprovalConfig;
  /** What the tool goes through while it runs. */
  live?: ActivityItem[];
  /** Only the last message can still be waiting for an answer. */
  inLastMessage: boolean;
  onApprovalResponse: (
    approvalId: string,
    approved: boolean,
    reason?: string,
  ) => void;
}) {
  const name = getToolName(part);
  const labels = withQuery(
    name,
    allLabels[name] ?? { running: "Pracuji…", done: "Hotovo" },
    part.input,
  );
  const failedText = labels.failed ?? `${labels.done} – nepovedlo se`;
  // Nothing was done: the tool waits for a payment (the card says how).
  if (part.state === "output-available" && isPaymentRequired(part.output)) {
    return (
      <div className="text-muted-foreground flex flex-col gap-1 text-sm">
        <StatusLine
          icon="payment"
          text={labels.paymentRequired ?? "Čeká na zaplacení"}
        />
      </div>
    );
  }
  // An unfinished call the conversation moved past will not finish.
  const abandoned = !inLastMessage && !FINISHED_STATES.has(part.state);
  const running =
    !abandoned &&
    (part.state === "input-streaming" ||
      part.state === "input-available" ||
      (part.state === "approval-responded" && part.approval.approved));
  const failed = abandoned || toolFailed(part);

  if (
    approval &&
    part.state !== "input-streaming" &&
    part.state !== "input-available"
  ) {
    const denied =
      part.state === "output-denied" ||
      (part.state === "approval-responded" && !part.approval.approved) ||
      (abandoned && part.state === "approval-requested");
    return (
      <div className="bg-background max-w-md rounded-xl border px-4 py-3.5 shadow-xs">
        <p className="font-serif text-lg leading-snug font-semibold">
          {approval.title(part.input)}
        </p>
        {part.state === "approval-requested" && !abandoned ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={() => onApprovalResponse(part.approval.id, true)}
            >
              {approval.approveLabel}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                onApprovalResponse(part.approval.id, false, approval.denyReason)
              }
            >
              {approval.denyLabel}
            </Button>
          </div>
        ) : (
          <div className="text-muted-foreground mt-2 text-sm">
            {denied ? (
              <StatusLine icon="none" text={approval.deniedText} />
            ) : running ? (
              <StatusLine icon="running" text={labels.running} />
            ) : failed ? (
              <StatusLine icon="failed" text={failedText} />
            ) : (
              <StatusLine icon="done" text={labels.done} />
            )}
          </div>
        )}
      </div>
    );
  }

  if (running && live && live.length > 0) {
    return <ActivityTrail items={live} summary={labels.running} live />;
  }
  const finished = running
    ? []
    : activityOf(part.state === "output-available" ? part.output : null);
  if (finished.length > 0) {
    return (
      <ActivityTrail
        items={finished}
        summary={failed ? failedText : labels.done}
        failed={failed}
      />
    );
  }

  return (
    <div className="text-muted-foreground flex flex-col gap-1 text-sm">
      <StatusLine
        icon={running ? "running" : failed ? "failed" : "done"}
        text={running ? labels.running : failed ? failedText : labels.done}
      />
    </div>
  );
}

function MessageView({
  message,
  isLast,
  uploads,
  toolLabels,
  approvals,
  liveActivity,
  onApprovalResponse,
  onChoose,
}: {
  message: UIMessage;
  isLast: boolean;
  uploads: Record<string, UploadInfo>;
  toolLabels: Record<string, ToolLabel>;
  approvals?: Record<string, ApprovalConfig>;
  liveActivity: Record<string, ActivityItem[]>;
  onApprovalResponse: (
    approvalId: string,
    approved: boolean,
    reason?: string,
  ) => void;
  onChoose: (toolCallId: string, chosen: string) => void;
}) {
  if (isHiddenMessage(message)) return null;
  const source = (message.metadata as ChronicleMessageMetadata | undefined)
    ?.source;
  const sourceLabel = source ? EXTERNAL_SOURCE_LABELS[source] : null;

  if (message.role === "user") {
    const text = message.parts
      .map((p) => (p.type === "text" ? p.text : ""))
      .join("");
    const files = attachmentsOf(message);
    return (
      <div className="flex flex-col items-end gap-2">
        {sourceLabel && (
          <span className="text-muted-foreground -mb-1 text-xs">
            {sourceLabel.from}
          </span>
        )}
        {files.length > 0 && (
          <div className="flex max-w-[85%] flex-wrap justify-end gap-2">
            {files.map((f) => (
              <AttachmentTile
                key={f.uploadId}
                fileName={f.fileName}
                mimeType={f.mimeType}
                state={tileState(f.uploadId, uploads)}
                itemsCreated={uploads[f.uploadId]?.itemsCreated}
                error={uploads[f.uploadId]?.errorMessage}
              />
            ))}
          </div>
        )}
        {text.trim() && (
          <div className="bg-muted max-w-[85%] rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap">
            {text}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {sourceLabel && (
        <div className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
          <Terminal className="size-3.5" />
          {sourceLabel.name}
        </div>
      )}
      {message.parts.map((part, i) => {
        if (part.type === "data-actions") {
          const notes = (part.data as { notes?: string[] })?.notes ?? [];
          // Shown like the app's own finished tool lines.
          return (
            <div
              key={i}
              className="text-muted-foreground flex flex-col gap-1 text-sm"
            >
              {notes.map((note, j) => (
                <StatusLine key={j} icon="done" text={note} />
              ))}
            </div>
          );
        }
        if (part.type === "text") {
          if (!part.text.trim()) return null;
          return (
            <div
              key={i}
              className="prose prose-neutral prose-p:my-2 prose-ul:my-2 prose-li:my-0.5 max-w-none text-[15px] leading-relaxed"
            >
              <Markdown remarkPlugins={[remarkGfm]}>{part.text}</Markdown>
            </div>
          );
        }
        if (isToolUIPart(part)) {
          const name = getToolName(part);
          if (name === OFFER_CHOICES_TOOL) {
            if (part.state === "input-streaming") return null;
            const input = part.input as OfferChoicesInput;
            const answered = part.state === "output-available";
            return (
              <ChoiceCard
                key={i}
                question={input.question}
                options={input.options ?? []}
                state={answered ? "answered" : isLast ? "open" : "abandoned"}
                chosenId={
                  answered
                    ? (part.output as OfferChoicesOutput | undefined)?.chosen
                    : undefined
                }
                onChoose={(chosen) => onChoose(part.toolCallId, chosen)}
              />
            );
          }
          return (
            <ToolStatus
              key={i}
              part={part}
              labels={toolLabels}
              approval={approvals?.[name]}
              live={liveActivity[part.toolCallId]}
              inLastMessage={isLast}
              onApprovalResponse={onApprovalResponse}
            />
          );
        }
        return null;
      })}
    </div>
  );
}

export function ChatPanel({
  api,
  initialMessages,
  uploadsEnabled,
  uploadMunicipalityId = null,
  uploadYear = null,
  uploadChronicleId = null,
  toolLabels,
  emptyState,
  suggestions = [],
  kickoff = false,
  startWith = null,
  watch,
  clientTools = [],
  approvals,
  onData,
  onTurnFinished,
  onClientToolCall,
  reloadMessages,
  turnRunning = false,
  onConversationMoved,
  onTurnSettled,
  onPaymentRequired,
  afterMessages,
  sendTrigger = null,
  footnote = "Dalimil se může mýlit. Než text zapíšete do kroniky, zkontrolujte ho.",
}: ChatPanelProps) {
  const [input, setInput] = useState("");
  /**
   * A turn runs on the server without this page reading it: begun before the
   * page opened (also one that continues Dalimil's reply, after a choice or
   * an approval), or one whose answer the page lost or stopped.
   */
  const [waitingForTurn, setWaitingForTurn] = useState(turnRunning);
  /** The user stopped the turn waited for: show what it stored, no more. */
  const [stopping, setStopping] = useState(false);
  /**
   * The page gave up waiting: the conversation could not be loaded (offline,
   * signed out). Shown with "Zkusit znovu" while the conversation stays as
   * it was then (`messages`); `stopped` keeps the user's Stop for the retry.
   */
  const [lostTurn, setLostTurn] = useState<{
    messages: UIMessage[];
    stopped: boolean;
  } | null>(null);
  /**
   * The user's message stopped before its turn began (`early`): its request
   * may still reach the server and begin stopped, storing it. Until then
   * (`until`) the page does not take it for refused and put it back.
   */
  const stoppedBeforeTurn = useRef<{ messageId: string; until: number } | null>(
    null,
  );
  /** What running tools go through, by tool call (data-activity). */
  const [liveActivity, setLiveActivity] = useState<
    Record<string, ActivityItem[]>
  >({});
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** Uploads still being read when their message was sent. */
  const awaiting = useRef(new Set<string>());
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottom = useRef(true);

  /** The payment the message just sent was refused for (402), until its request ends. */
  const refusedFor = useRef<PaymentRequired | null>(null);
  /** A refused message waits for another turn running on the server: settled as stopped. */
  const refusedWhileRunning = useRef(false);
  /**
   * After a refusal (402) nothing runs until the chronicle is paid: the
   * triggers the chat sends on its own wait while the conversation ends
   * where the refusal left it (`after`: its last message), so that they are
   * not refused again and again.
   */
  const [refusal, setRefusal] = useState<{ after?: string } | null>(null);

  // The chat keeps the callbacks it was created with; read the latest props.
  const callbacks = useRef({
    onData,
    onTurnFinished,
    onClientToolCall,
    onConversationMoved,
    onTurnSettled,
    onPaymentRequired,
    canWait: Boolean(reloadMessages),
  });
  useEffect(() => {
    callbacks.current = {
      onData,
      onTurnFinished,
      onClientToolCall,
      onConversationMoved,
      onTurnSettled,
      onPaymentRequired,
      canWait: Boolean(reloadMessages),
    };
  });
  /** Handles a refused message (set below, once the page's steps exist). */
  const refuseRef = useRef<(payment: PaymentRequired) => void>(() => {});

  // Tools the browser answers: the chat's own plus the choice card.
  const answeredInBrowser = useMemo(
    () => [...clientTools, OFFER_CHOICES_TOOL],
    [clientTools],
  );

  const transport = useMemo(
    () =>
      new DefaultChatTransport<UIMessage>({
        api,
        prepareSendMessagesRequest: ({ messages }) => ({
          body: { message: messages[messages.length - 1] },
        }),
      }),
    [api],
  );

  const {
    messages,
    sendMessage,
    regenerate,
    status,
    stop,
    error,
    clearError,
    setMessages,
    addToolOutput,
    addToolApprovalResponse,
  } = useChat<UIMessage>({
    id: api,
    messages: initialMessages,
    transport,
    sendAutomaticallyWhen: ({ messages }) =>
      shouldSendAutomatically(messages, answeredInBrowser),
    onToolCall: ({ toolCall }) => {
      const handler = callbacks.current.onClientToolCall;
      if (toolCall.dynamic || !handler) return;
      // A choice card waits for the user's click.
      if (toolCall.toolName === OFFER_CHOICES_TOOL) return;
      if (!clientTools.includes(toolCall.toolName)) return;
      // Not awaited: the stream must not wait for the browser.
      void (async () => {
        try {
          const output = await handler(toolCall.toolName, toolCall.input);
          await addToolOutput({
            tool: toolCall.toolName,
            toolCallId: toolCall.toolCallId,
            output,
          });
        } catch (e) {
          await addToolOutput({
            state: "output-error",
            tool: toolCall.toolName,
            toolCallId: toolCall.toolCallId,
            errorText: e instanceof Error ? e.message : String(e),
          });
        }
      })();
    },
    onData: (part) => {
      if (part.type === "data-activity") {
        const { toolCallId, item } = part.data as ActivityEvent;
        setLiveActivity((all) => ({
          ...all,
          [toolCallId]: mergeActivity(all[toolCallId] ?? [], item),
        }));
      }
      callbacks.current.onData?.(part);
    },
    onFinish: ({ isAbort, isError }) => {
      const refused = refusedFor.current;
      refusedFor.current = null;
      if (refused) refuseRef.current(refused);
      callbacks.current.onTurnFinished?.({ completed: !isAbort && !isError });
    },
    // The page lost the answer, but the turn runs on on the server: wait
    // for it instead of showing the error (the poll below settles it). A
    // message refused for a payment is handled once its request has ended.
    onError: (e) => {
      const payment = callbacks.current.onPaymentRequired
        ? paymentRequiredOf(e)
        : null;
      if (payment) refusedFor.current = payment;
      else if (callbacks.current.canWait && turnMayRunOn(e)) {
        setWaitingForTurn(true);
      }
    },
  });

  const streaming = status === "submitted" || status === "streaming";
  /** Dalimil is answering: in this page or, begun earlier, on the server. */
  const busy = streaming || waitingForTurn;
  const latest = useRef({ messages, busy, stopping });
  useEffect(() => {
    latest.current = { messages, busy, stopping };
  });

  // A message the server will not answer goes back into the box: its text
  // before anything typed since, its files among the attached ones.
  const putBack = useCallback((message: UIMessage) => {
    const text = messageText(message);
    if (text) {
      setInput((typed) => [text, typed.trim()].filter(Boolean).join("\n\n"));
    }
    const files = attachmentsOf(message);
    for (const f of files) awaiting.current.delete(f.uploadId);
    if (files.length === 0) return;
    setPending((prev) => [
      ...files
        .filter((f) => !prev.some((p) => p.uploadId === f.uploadId))
        .map(
          (f): PendingFile => ({
            localId: crypto.randomUUID(),
            fileName: f.fileName,
            mimeType: f.mimeType,
            fileSize: f.fileSize,
            uploadId: f.uploadId,
            state: "uploaded",
            error: null,
          }),
        ),
      ...prev,
    ]);
  }, []);

  // A turn that ran on on the server has ended: follow the conversation
  // where the turn moved it, or show what it stored – with the user's last
  // message sent again after it when the turn did not store it (refused
  // with 409, or lost on the way), and asked again when no reply was stored.
  // A turn the user stopped (`stopped`, by default whether the page is
  // stopping, or the message waited for was refused for a payment) is not
  // asked again, and a message it refused goes back into the box.
  const settleTurn = useCallback(
    (
      loaded: LoadedConversation,
      stopped = latest.current.stopping || refusedWhileRunning.current,
    ) => {
      clearError();
      setWaitingForTurn(false);
      setStopping(false);
      setLostTurn(null);
      stoppedBeforeTurn.current = null;
      refusedWhileRunning.current = false;
      const current = latest.current.messages;
      const move = loaded.movedTo;
      if (move && current.some((m) => m.id === move.messageId)) {
        callbacks.current.onConversationMoved?.(move.entryId);
        return;
      }
      const lastUser = current.filter((m) => m.role === "user").at(-1);
      const unsent =
        lastUser && !loaded.messages.some((m) => m.id === lastUser.id)
          ? lastUser
          : null;
      callbacks.current.onTurnSettled?.();
      if (stopped) {
        setMessages(loaded.messages);
        if (unsent) putBack(unsent);
        return;
      }
      const next = unsent ? [...loaded.messages, unsent] : loaded.messages;
      setMessages(next);
      if (replyBrokeOff(next)) void regenerate();
    },
    [clearError, setMessages, regenerate, putBack],
  );

  // A message refused for a payment (402) is the user's to send again once
  // the chronicle is paid: it goes back into the box, as after Stop, and the
  // caller shows the payment – never the error. The payment is checked
  // before a running turn is: when one runs, the page waits for it and
  // shows what it stored first, as after a 409.
  const refuse = useCallback(
    async (payment: PaymentRequired) => {
      callbacks.current.onPaymentRequired?.(payment);
      const loaded = (await reloadMessages?.().catch(() => null)) ?? null;
      if (loaded?.turnRunning) {
        refusedWhileRunning.current = true;
        setWaitingForTurn(true);
        return;
      }
      if (loaded) {
        settleTurn(loaded, true);
        setRefusal({ after: loaded.messages.at(-1)?.id });
        return;
      }
      // Not loaded: the refused message was not stored.
      clearError();
      const current = latest.current.messages;
      const sent = current.at(-1);
      if (sent?.role !== "user") {
        setRefusal({ after: sent?.id });
        return;
      }
      setMessages(current.slice(0, -1));
      putBack(sent);
      setRefusal({ after: current.at(-2)?.id });
    },
    [reloadMessages, settleTurn, clearError, setMessages, putBack],
  );
  useEffect(() => {
    refuseRef.current = (payment) => void refuse(payment);
  });

  // An empty conversation starts with Dalimil speaking first; so does one
  // the caller hands a start trigger. A turn that broke off before Dalimil
  // replied (the page closed, the server failed) is asked again. Decided
  // once, from the messages the chat began with (as `useChat` takes them):
  // the conversation the page is rendered with later – again from the
  // server, mid-turn – ends with a message this page may still be getting
  // the answer to, and asking it again would answer it twice.
  const kickedOff = useRef(false);
  useEffect(() => {
    if (kickedOff.current) return;
    kickedOff.current = true;
    // Dalimil is still answering it: wait below instead.
    if (waitingForTurn) return;
    if (replyBrokeOff(initialMessages)) {
      void regenerate();
      return;
    }
    const trigger: ChatTrigger | null =
      startWith ??
      (kickoff && initialMessages.length === 0 ? { kind: "kickoff" } : null);
    if (!trigger) return;
    sendMessage({ parts: [{ type: "data-trigger", data: trigger }] });
  }, [
    kickoff,
    startWith,
    initialMessages,
    sendMessage,
    regenerate,
    waitingForTurn,
  ]);

  // Waiting for a turn that runs on the server: settle it once it ends –
  // a stopped one is asked about soon, it winds down in a moment. A message
  // stopped before its turn began is waited for while its request may still
  // come (`stoppedBeforeTurn`). Asked again while offline, so a dropped
  // connection settles once back; after `MAX_FAILED_LOADS` failed loads in
  // a row the page stops asking and offers "Zkusit znovu".
  useEffect(() => {
    if (!waitingForTurn || !reloadMessages) return;
    let done = false;
    let failed = 0;
    const check = async () => {
      const next = await reloadMessages().catch(() => null);
      if (done) return;
      if (!next) {
        failed += 1;
        if (failed < MAX_FAILED_LOADS) return;
        finish();
        setWaitingForTurn(false);
        setStopping(false);
        setLostTurn({
          messages: latest.current.messages,
          stopped: stopping || refusedWhileRunning.current,
        });
        return;
      }
      failed = 0;
      if (next.turnRunning) return;
      const held = stoppedBeforeTurn.current;
      if (
        held &&
        Date.now() < held.until &&
        !next.messages.some((m) => m.id === held.messageId)
      ) {
        return;
      }
      finish();
      settleTurn(next);
    };
    const soon = stopping
      ? setTimeout(check, STOPPED_TURN_CHECK_MS)
      : undefined;
    const timer = setInterval(check, TURN_POLL_MS);
    const finish = () => {
      done = true;
      clearTimeout(soon);
      clearInterval(timer);
    };
    return finish;
  }, [waitingForTurn, stopping, reloadMessages, settleTurn]);

  // A refusal for a payment is no error: the payment shows instead.
  const refusedForPayment = Boolean(
    onPaymentRequired && error && paymentRequiredOf(error),
  );

  // After a server error (shown, not waited for) the turn may still have
  // moved the conversation – a chronicle founded before the error: once the
  // turn has ended, follow it there without waiting for "Zkusit znovu".
  // Only pages whose conversation can move (`onConversationMoved`) ask, and
  // not after `MAX_FAILED_LOADS` failed loads in a row.
  const serverError =
    error && !waitingForTurn && !turnMayRunOn(error) && !refusedForPayment
      ? error
      : null;
  useEffect(() => {
    if (!serverError || !reloadMessages) return;
    if (!callbacks.current.onConversationMoved) return;
    let stopped = false;
    let failed = 0;
    const timer = setInterval(async () => {
      const loaded = await reloadMessages().catch(() => null);
      if (stopped) return;
      if (!loaded) {
        failed += 1;
        if (failed < MAX_FAILED_LOADS) return;
        stopped = true;
        clearInterval(timer);
        return;
      }
      failed = 0;
      if (loaded.turnRunning) return;
      stopped = true;
      clearInterval(timer);
      const move = loaded.movedTo;
      if (
        move &&
        latest.current.messages.some((m) => m.id === move.messageId)
      ) {
        clearError();
        callbacks.current.onConversationMoved?.(move.entryId);
      }
    }, TURN_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [serverError, reloadMessages, clearError]);

  // The wait the page gave up, until the conversation changes (a new turn).
  const lostWait = lostTurn?.messages === messages ? lostTurn : null;
  const errorText = lostWait
    ? CHAT_LOAD_FAILED
    : error && !refusedForPayment
      ? chatErrorText(error)
      : null;

  // After a failed turn: an answer the server has not taken yet (an approval
  // or the browser's location) is sent again as it is. Otherwise the failed
  // turn may have run on and stored its reply: show it, wait for it while it
  // runs, follow it where it moved the conversation, and ask again only when
  // no reply was stored – or, after a server error, when the stored reply
  // got no further than the one cut off here. After a wait the page gave up
  // the turn ran on the server: load it again, nothing is asked again.
  const retry = async () => {
    stickToBottom.current = true;
    if (lostWait) {
      const loaded = await reloadMessages?.().catch(() => null);
      // Still not loaded: the error stays.
      if (!loaded) return;
      setLostTurn(null);
      if (loaded.turnRunning) {
        setStopping(lostWait.stopped);
        setWaitingForTurn(true);
      } else settleTurn(loaded, lostWait.stopped);
      return;
    }
    if (shouldSendAutomatically(messages, answeredInBrowser)) {
      void sendMessage();
      return;
    }
    const failure = error;
    const loaded = await reloadMessages?.().catch(() => null);
    if (!loaded) {
      void regenerate();
      return;
    }
    if (loaded.turnRunning) {
      setWaitingForTurn(true);
      return;
    }
    const move = loaded.movedTo;
    const moved = move && messages.some((m) => m.id === move.messageId);
    const serverFailed = failure && !turnMayRunOn(failure);
    if (
      !moved &&
      serverFailed &&
      !storedGotFurther(loaded.messages, messages)
    ) {
      void regenerate();
    } else settleTurn(loaded);
  };

  const respondToApproval = (
    approvalId: string,
    approved: boolean,
    reason?: string,
  ) => {
    stickToBottom.current = true;
    void addToolApprovalResponse({ id: approvalId, approved, reason });
  };

  const choose = (toolCallId: string, chosen: string) => {
    stickToBottom.current = true;
    void addToolOutput({
      tool: OFFER_CHOICES_TOOL,
      toolCallId,
      output: { chosen } satisfies OfferChoicesOutput,
    });
  };

  // The turn runs on on the server without the page: stop it there (it
  // keeps what Dalimil said so far), and stop reading it here. Before his
  // answer starts the turn may not have begun yet: the Stop names the
  // message sent, and its turn then begins stopped. A page that only waits
  // for the turn names none: it stops whatever turn runs. Then the page
  // waits until the stopped turn has wound down and shows what it stored
  // (or follows it where it moved the conversation). When another message's
  // turn runs (another tab), the user's message only gets refused: it goes
  // back into the box at once, and that turn goes on. Until the server says
  // which, and when its turn may still begin stopped (`early`, or the Stop
  // did not get through), the message is held as stopped before its turn.
  const stopTurn = () => {
    const sent = status === "submitted" ? messages.at(-1) : undefined;
    const init: RequestInit = sent
      ? { method: "POST", body: JSON.stringify({ messageId: sent.id }) }
      : { method: "POST" };
    const outcome = fetch(`${api}/stop`, init)
      .then(async (res) =>
        res.ok
          ? ((await res.json()) as { stopped?: StopOutcome }).stopped
          : undefined,
      )
      .catch(() => {
        // Offline: the turn just runs to its end.
        return undefined;
      });
    if (streaming) void stop();
    if (!reloadMessages) return;
    setStopping(true);
    setWaitingForTurn(true);
    if (sent?.role !== "user") return;
    const held = { messageId: sent.id, until: Date.now() + PENDING_STOP_MS };
    stoppedBeforeTurn.current = held;
    void outcome.then((stopped) => {
      if (stopped === "early" || stopped === undefined) return;
      if (stoppedBeforeTurn.current === held) stoppedBeforeTurn.current = null;
      if (stopped !== "other-turn") return;
      clearError();
      setWaitingForTurn(false);
      setStopping(false);
      setMessages((current) => current.filter((m) => m.id !== sent.id));
      putBack(sent);
    });
  };

  // Waiting for something outside the chat (e.g. the website being read):
  // ask now and then, and tell Dalimil once it is ready.
  const watchRef = useRef(watch);
  useEffect(() => {
    watchRef.current = watch;
  });
  // Nothing runs after a refusal until the conversation goes on (a message
  // from the user, the payment's trigger).
  const paused = refusal !== null && messages.at(-1)?.id === refusal.after;
  const watching = Boolean(
    watch &&
    !busy &&
    !paused &&
    !waitsForUser(messages) &&
    watch.active(messages),
  );
  useEffect(() => {
    if (!watching) return;
    let stopped = false;
    const check = async () => {
      const w = watchRef.current;
      if (!w || stopped) return;
      const ready = await w.ready().catch(() => false);
      if (!ready || stopped) return;
      stopped = true;
      stickToBottom.current = true;
      sendMessage({ parts: [{ type: "data-trigger", data: w.trigger }] });
    };
    void check();
    const timer = setInterval(check, watchRef.current?.intervalMs ?? 15_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [watching, sendMessage]);

  // A trigger from outside (the payment arrived) goes the way the watch's
  // does: once Dalimil is free and no question waits for an answer – nor
  // an answer just given, which the chat is about to send.
  const sentTriggers = useRef(new Set<string>());
  const free =
    !busy &&
    !waitsForUser(messages) &&
    !shouldSendAutomatically(messages, answeredInBrowser);
  useEffect(() => {
    if (!sendTrigger || !free || sentTriggers.current.has(sendTrigger.id)) {
      return;
    }
    sentTriggers.current.add(sendTrigger.id);
    stickToBottom.current = true;
    sendMessage({
      parts: [{ type: "data-trigger", data: sendTrigger.trigger }],
    });
  }, [sendTrigger, free, sendMessage]);

  // A turn that ended here on writing that waited for a payment brings up
  // the payment. The conversation the chat began with is the caller's to
  // judge (the chronicle may be paid since).
  const notedPayment = useRef(
    lastPaymentRequired(initialMessages)?.toolCallId ?? null,
  );
  const turnPayment = useMemo(
    () => (busy ? null : lastPaymentRequired(messages)),
    [busy, messages],
  );
  useEffect(() => {
    if (!turnPayment || notedPayment.current === turnPayment.toolCallId) {
      return;
    }
    notedPayment.current = turnPayment.toolCallId;
    callbacks.current.onPaymentRequired?.(turnPayment);
  }, [turnPayment]);

  // Back in this window: show messages written meanwhile in Claude Code.
  useEffect(() => {
    if (!reloadMessages) return;
    const onFocus = async () => {
      if (latest.current.busy) return;
      const loaded = await reloadMessages().catch(() => null);
      // A conversation moved into a chronicle is not stored here any more.
      if (!loaded || loaded.movedTo || latest.current.busy) return;
      const next = loaded.messages;
      const current = latest.current.messages;
      const last = current.at(-1);
      const nextLast = next.at(-1);
      if (
        next.length !== current.length ||
        nextLast?.id !== last?.id ||
        nextLast?.parts.length !== last?.parts.length
      ) {
        setMessages(next);
      }
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [reloadMessages, setMessages]);

  const sentIds = messages.flatMap((m) =>
    attachmentsOf(m).map((f) => f.uploadId),
  );
  const pendingIds = pending.flatMap((p) => (p.uploadId ? [p.uploadId] : []));
  const { infos: uploads, seed } = useUploadStatuses([
    ...sentIds,
    ...pendingIds,
  ]);

  // Files of sent messages that are being read (also after a reload).
  useEffect(() => {
    for (const id of sentIds) {
      if (uploads[id]?.status === "processing") awaiting.current.add(id);
    }
  }, [sentIds, uploads]);

  // When the files of a message are done, Dalimil sums them up on its own.
  useEffect(() => {
    if (status !== "ready" || paused) return;
    const statuses = Object.fromEntries(
      Object.entries(uploads).map(([id, info]) => [id, info.status]),
    );
    const ids = uploadsReadyTrigger(messages, statuses, awaiting.current);
    if (!ids) return;
    for (const id of ids) awaiting.current.delete(id);
    stickToBottom.current = true;
    sendMessage({
      parts: [
        {
          type: "data-trigger",
          data: { kind: "uploads-processed", uploadIds: ids },
        },
      ],
    });
  }, [status, paused, messages, uploads, sendMessage]);

  const addFiles = (files: File[]) => {
    if (!uploadsEnabled) return;
    for (const file of files) {
      const localId = crypto.randomUUID();
      const tooBig = file.size > MAX_FILE_SIZE;
      setPending((prev) => [
        ...prev,
        {
          localId,
          fileName: file.name,
          mimeType: file.type,
          fileSize: file.size,
          uploadId: null,
          state: tooBig ? "failed" : "uploading",
          error: tooBig ? "Soubor je příliš velký (max 50 MB)" : null,
        },
      ]);
      if (tooBig) continue;

      const body = new FormData();
      body.append("file", file);
      if (uploadMunicipalityId) {
        body.append("municipalityId", uploadMunicipalityId);
      }
      if (uploadYear) body.append("year", String(uploadYear));
      if (uploadChronicleId) body.append("chronicleId", uploadChronicleId);
      void fetch("/api/uploads", { method: "POST", body })
        .then(async (res) => {
          const json = await res.json().catch(() => ({}));
          if (!res.ok || !json.upload) {
            throw new Error(json.error ?? "Soubor se nepodařilo nahrát.");
          }
          const upload = json.upload;
          seed(upload.id, {
            status: upload.status,
            itemsCreated: upload.itemsCreated ?? 0,
            errorMessage: upload.errorMessage ?? null,
          });
          setPending((prev) =>
            prev.map((p) =>
              p.localId === localId
                ? {
                    ...p,
                    uploadId: upload.id,
                    mimeType: upload.mimeType,
                    state: "uploaded",
                  }
                : p,
            ),
          );
        })
        .catch((e: unknown) => {
          setPending((prev) =>
            prev.map((p) =>
              p.localId === localId
                ? {
                    ...p,
                    state: "failed",
                    error:
                      e instanceof Error
                        ? e.message
                        : "Soubor se nepodařilo nahrát.",
                  }
                : p,
            ),
          );
        });
    }
  };

  // Files attached but not sent survive a reload of the page (e.g. when
  // the user attached them while Dalimil was still answering).
  const restoredUnsent = useRef(false);
  useEffect(() => {
    if (!restoredUnsent.current) {
      restoredUnsent.current = true;
      const saved = readUnsentFiles(api);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage is only readable after mount
      if (saved.length > 0) setPending(saved);
      return;
    }
    writeUnsentFiles(api, pending);
  }, [api, pending]);

  const uploading = pending.some((p) => p.state === "uploading");
  const ready = pending.filter((p) => p.uploadId !== null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages, status]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [input]);

  const send = (text: string) => {
    const trimmed = text.trim();
    if ((!trimmed && ready.length === 0) || busy || uploading) return;
    const files: AttachmentRef[] = ready.map((p) => ({
      uploadId: p.uploadId!,
      fileName: p.fileName,
      mimeType: p.mimeType,
      fileSize: p.fileSize,
    }));
    for (const f of files) {
      if ((uploads[f.uploadId]?.status ?? "processing") === "processing") {
        awaiting.current.add(f.uploadId);
      }
    }
    stickToBottom.current = true;
    sendMessage({
      parts: [
        ...(trimmed ? [{ type: "text" as const, text: trimmed }] : []),
        ...(files.length
          ? [{ type: "data-attachments" as const, data: { files } }]
          : []),
      ],
    });
    setInput("");
    setPending([]);
  };

  const visibleCount = messages.filter((m) => !isHiddenMessage(m)).length;

  return (
    <div
      className="relative flex h-full min-h-0 flex-col"
      onDragEnter={(e) => {
        if (!uploadsEnabled || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        dragDepth.current += 1;
        setDragging(true);
      }}
      onDragOver={(e) => {
        if (!uploadsEnabled || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
      }}
      onDragLeave={() => {
        if (!dragging) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDrop={(e) => {
        if (!uploadsEnabled || !e.dataTransfer.files.length) return;
        e.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        addFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {dragging && (
        <div className="bg-background/85 border-primary/50 pointer-events-none absolute inset-3 z-10 flex items-center justify-center rounded-2xl border-2 border-dashed">
          <p className="text-lg font-medium">Pusťte soubory sem</p>
        </div>
      )}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <div className="mx-auto flex max-w-2xl flex-col gap-6 px-5 py-6">
          {visibleCount === 0 && !kickoff ? (
            <div className="pt-[12vh]">
              {emptyState}
              {suggestions.length > 0 && (
                <div className="mt-6 flex flex-wrap gap-2">
                  {suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => send(s)}
                      className="hover:bg-accent focus-visible:ring-ring rounded-full border px-3.5 py-1.5 text-sm outline-none focus-visible:ring-2"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            messages.map((m, i) => (
              <MessageView
                key={m.id}
                message={m}
                isLast={i === messages.length - 1}
                uploads={uploads}
                toolLabels={toolLabels}
                approvals={approvals}
                liveActivity={liveActivity}
                onApprovalResponse={respondToApproval}
                onChoose={choose}
              />
            ))
          )}

          {afterMessages}

          {waitingForTurn ? (
            <div className="text-muted-foreground flex items-center gap-2 text-sm">
              <Loader2 className="size-4 animate-spin" />
              {stopping
                ? "Dalimil se zastavuje…"
                : "Dalimil ještě dokončuje odpověď…"}
            </div>
          ) : (
            busy &&
            !replyShowsProgress(messages.at(-1)) && (
              <div className="text-muted-foreground flex items-center gap-2 text-sm">
                <Loader2 className="size-4 animate-spin" />
                Přemýšlím…
              </div>
            )
          )}

          {!busy && !error && replyStoppedAfterStep(messages, clientTools) && (
            <div className="text-muted-foreground flex flex-wrap items-center gap-3 text-sm">
              <span>Dalimil odpověď nedokončil.</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => send("Pokračuj.")}
              >
                Pokračovat
              </Button>
            </div>
          )}

          {errorText && !busy && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
            >
              <span>{errorText}</span>
              <Button
                size="sm"
                variant="outline"
                className="bg-background"
                onClick={retry}
              >
                <RotateCcw />
                Zkusit znovu
              </Button>
            </div>
          )}
        </div>
      </div>

      <div className="px-4 pb-4">
        <form
          className="bg-background focus-within:ring-ring/40 mx-auto flex max-w-2xl flex-col rounded-2xl border p-2 shadow-sm focus-within:ring-2"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
        >
          {pending.length > 0 && (
            <div className="flex flex-wrap gap-2 p-1 pb-2">
              {pending.map((p) => (
                <AttachmentTile
                  key={p.localId}
                  fileName={p.fileName}
                  mimeType={p.mimeType}
                  state={
                    p.state === "failed"
                      ? "failed"
                      : tileState(p.uploadId, uploads)
                  }
                  itemsCreated={
                    p.uploadId ? uploads[p.uploadId]?.itemsCreated : 0
                  }
                  error={
                    p.error ??
                    (p.uploadId ? uploads[p.uploadId]?.errorMessage : null)
                  }
                  onRemove={() =>
                    setPending((prev) =>
                      prev.filter((x) => x.localId !== p.localId),
                    )
                  }
                />
              ))}
            </div>
          )}
          {ready.length > 0 && (
            <p className="text-muted-foreground px-2 pb-2 text-xs">
              {ready.length > 1 ? "Soubory odešlete" : "Soubor odešlete"}{" "}
              šipkou,{" "}
              {busy
                ? `až Dalimil domluví. Do té doby ${ready.length > 1 ? "je" : "ho"} neuvidí.`
                : `teprve pak si ${ready.length > 1 ? "je" : "ho"} Dalimil přečte.`}
            </p>
          )}
          <div className="flex items-end gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ACCEPT_ATTRIBUTE}
              className="hidden"
              onChange={(e) => {
                addFiles(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
            <span
              title={
                uploadsEnabled
                  ? "Přiložit soubory"
                  : "Soubory půjde přiložit, až potvrdíte obec."
              }
            >
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label="Přiložit soubory"
                disabled={!uploadsEnabled}
                onClick={() => fileInputRef.current?.click()}
                className="text-muted-foreground rounded-full"
              >
                <Paperclip />
              </Button>
            </span>
            <label htmlFor="chat-input" className="sr-only">
              Zpráva pro Dalimila
            </label>
            <textarea
              id="chat-input"
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  send(input);
                }
              }}
              maxLength={MAX_USER_TEXT_CHARS}
              placeholder="Napište Dalimilovi…"
              className="placeholder:text-muted-foreground max-h-[200px] min-h-[40px] flex-1 resize-none bg-transparent px-2 py-2 text-[15px] leading-relaxed outline-none"
            />
            {streaming || waitingForTurn ? (
              <Button
                type="button"
                size="icon"
                variant="secondary"
                onClick={stopTurn}
                aria-label="Zastavit"
                className="rounded-full"
              >
                <Square className="size-3.5 fill-current" />
              </Button>
            ) : (
              <Button
                type="submit"
                size="icon"
                disabled={
                  (!input.trim() && ready.length === 0) ||
                  uploading ||
                  waitingForTurn
                }
                aria-label="Odeslat"
                className="rounded-full"
              >
                <ArrowUp />
              </Button>
            )}
          </div>
        </form>
        <p className="text-muted-foreground mx-auto mt-2 max-w-2xl px-2 text-center text-xs">
          {footnote}
        </p>
      </div>
    </div>
  );
}
