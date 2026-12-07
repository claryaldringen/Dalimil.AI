"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, getToolName, isToolUIPart } from "ai";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle,
  ArrowUp,
  Check,
  Loader2,
  Paperclip,
  Square,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ACCEPT_ATTRIBUTE,
  MAX_FILE_SIZE,
} from "@/application/validators/upload";
import { isHiddenMessage, type AttachmentRef } from "@/lib/chat-parts";
import { AttachmentTile, type TileState } from "./attachment-tile";
import { attachmentsOf, uploadsReadyTrigger } from "./attachments";
import { useUploadStatuses, type UploadInfo } from "./use-upload-statuses";
import {
  CHAT_TOOL_LABELS,
  type ChronicleEvent,
  type ChronicleUIMessage,
} from "@/lib/chronicle-chat";

interface ChatPanelProps {
  entryId: string;
  year: number;
  initialMessages: ChronicleUIMessage[];
  fetchLog: { label: string; ok: boolean }[];
  onEvent: (event: ChronicleEvent) => void;
  onTurnFinished: () => void;
  /** Files can be attached (off until the user has a municipality). */
  uploadsEnabled: boolean;
}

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

function tileState(
  uploadId: string | null,
  infos: Record<string, UploadInfo>,
): TileState {
  if (!uploadId) return "uploading";
  return infos[uploadId]?.status ?? "processing";
}

function suggestions(year: number): string[] {
  return [
    `Co už o roce ${year} víme?`,
    `Stáhni veřejné údaje za rok ${year}`,
    "Chci doplnit, co se v obci dělo",
    "Napiš celou kroniku",
  ];
}

type MessagePart = ChronicleUIMessage["parts"][number];

function ToolStatus({
  part,
  fetchLog,
}: {
  part: MessagePart;
  fetchLog: { label: string; ok: boolean }[];
}) {
  if (!isToolUIPart(part)) return null;
  const name = getToolName(part);
  const labels = CHAT_TOOL_LABELS[name] ?? {
    running: "Pracuji…",
    done: "Hotovo",
  };
  const running =
    part.state === "input-streaming" || part.state === "input-available";
  const output =
    part.state === "output-available"
      ? (part.output as { ok?: boolean; success?: boolean } | undefined)
      : undefined;
  const failed =
    part.state === "output-error" ||
    output?.ok === false ||
    output?.success === false;

  return (
    <div className="text-muted-foreground flex flex-col gap-1 text-sm">
      <div className="flex items-center gap-2">
        {running ? (
          <Loader2 className="text-primary size-4 animate-spin" />
        ) : failed ? (
          <AlertTriangle className="size-4 text-amber-600" />
        ) : (
          <Check className="size-4 text-emerald-700" />
        )}
        <span>
          {running
            ? labels.running
            : failed
              ? `${labels.done} – nepovedlo se`
              : labels.done}
        </span>
      </div>
      {running && name === "fetchPublicData" && fetchLog.length > 0 && (
        <ul className="ml-6 space-y-0.5 text-xs">
          {fetchLog.map((f) => (
            <li key={f.label}>
              {f.ok ? "Hotovo" : "Nepodařilo se"}: {f.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function MessageView({
  message,
  fetchLog,
  uploads,
}: {
  message: ChronicleUIMessage;
  fetchLog: { label: string; ok: boolean }[];
  uploads: Record<string, UploadInfo>;
}) {
  if (isHiddenMessage(message)) return null;

  if (message.role === "user") {
    const text = message.parts
      .map((p) => (p.type === "text" ? p.text : ""))
      .join("");
    const files = attachmentsOf(message);
    return (
      <div className="flex flex-col items-end gap-2">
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
      {message.parts.map((part, i) => {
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
          return <ToolStatus key={i} part={part} fetchLog={fetchLog} />;
        }
        return null;
      })}
    </div>
  );
}

export function ChatPanel({
  entryId,
  year,
  initialMessages,
  fetchLog,
  onEvent,
  onTurnFinished,
  uploadsEnabled,
}: ChatPanelProps) {
  const [input, setInput] = useState("");
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** Uploads still being read when their message was sent. */
  const awaiting = useRef(new Set<string>());
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottom = useRef(true);

  const transport = useMemo(
    () =>
      new DefaultChatTransport<ChronicleUIMessage>({
        api: `/api/chronicle/entries/${entryId}/chat`,
        prepareSendMessagesRequest: ({ messages }) => ({
          body: { message: messages[messages.length - 1] },
        }),
      }),
    [entryId],
  );

  const { messages, sendMessage, status, stop, error } =
    useChat<ChronicleUIMessage>({
      id: entryId,
      messages: initialMessages,
      transport,
      onData: (part) => {
        if (part.type === "data-chronicle") {
          onEvent(part.data as ChronicleEvent);
        }
      },
      onFinish: () => onTurnFinished(),
    });

  const busy = status === "submitted" || status === "streaming";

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
    if (status !== "ready") return;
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
  }, [status, messages, uploads, sendMessage]);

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

  const lastIsUser = messages[messages.length - 1]?.role === "user";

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
          {messages.length === 0 ? (
            <div className="pt-[12vh]">
              <h2 className="font-serif text-2xl font-semibold">
                Kronika za rok {year}
              </h2>
              <p className="text-muted-foreground mt-2 max-w-prose leading-relaxed">
                Napište, s čím chcete pomoct. Dalimil umí stáhnout veřejné
                údaje, zeptá se na to, co se v obci dělo, a kroniku sepíše. Text
                kroniky můžete kdykoli upravit i sami.
              </p>
              <div className="mt-6 flex flex-wrap gap-2">
                {suggestions(year).map((s) => (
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
            </div>
          ) : (
            messages.map((m) => (
              <MessageView
                key={m.id}
                message={m}
                fetchLog={fetchLog}
                uploads={uploads}
              />
            ))
          )}

          {busy && lastIsUser && (
            <div className="text-muted-foreground flex items-center gap-2 text-sm">
              <Loader2 className="size-4 animate-spin" />
              Přemýšlím…
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              Odpověď se nepodařilo dokončit. Zkontrolujte připojení a zkuste
              zprávu poslat znovu.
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
              placeholder="Napište Dalimilovi…"
              className="placeholder:text-muted-foreground max-h-[200px] min-h-[40px] flex-1 resize-none bg-transparent px-2 py-2 text-[15px] leading-relaxed outline-none"
            />
            {busy ? (
              <Button
                type="button"
                size="icon"
                variant="secondary"
                onClick={() => stop()}
                aria-label="Zastavit"
                className="rounded-full"
              >
                <Square className="size-3.5 fill-current" />
              </Button>
            ) : (
              <Button
                type="submit"
                size="icon"
                disabled={(!input.trim() && ready.length === 0) || uploading}
                aria-label="Odeslat"
                className="rounded-full"
              >
                <ArrowUp />
              </Button>
            )}
          </div>
        </form>
        <p className="text-muted-foreground mx-auto mt-2 max-w-2xl px-2 text-center text-xs">
          Dalimil se může mýlit. Než text zapíšete do kroniky, zkontrolujte ho.
        </p>
      </div>
    </div>
  );
}
