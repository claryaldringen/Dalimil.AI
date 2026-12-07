"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, getToolName, isToolUIPart } from "ai";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AlertTriangle, ArrowUp, Check, Loader2, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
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
}: {
  message: ChronicleUIMessage;
  fetchLog: { label: string; ok: boolean }[];
}) {
  if (message.role === "user") {
    const text = message.parts
      .map((p) => (p.type === "text" ? p.text : ""))
      .join("");
    return (
      <div className="flex justify-end">
        <div className="bg-muted max-w-[85%] rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap">
          {text}
        </div>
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
}: ChatPanelProps) {
  const [input, setInput] = useState("");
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
    if (!trimmed || busy) return;
    stickToBottom.current = true;
    sendMessage({ text: trimmed });
    setInput("");
  };

  const lastIsUser = messages[messages.length - 1]?.role === "user";

  return (
    <div className="flex h-full min-h-0 flex-col">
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
              <MessageView key={m.id} message={m} fetchLog={fetchLog} />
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
          className="bg-background focus-within:ring-ring/40 mx-auto flex max-w-2xl items-end gap-2 rounded-2xl border p-2 shadow-sm focus-within:ring-2"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
        >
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
              disabled={!input.trim()}
              aria-label="Odeslat"
              className="rounded-full"
            >
              <ArrowUp />
            </Button>
          )}
        </form>
        <p className="text-muted-foreground mx-auto mt-2 max-w-2xl px-2 text-center text-xs">
          Dalimil se může mýlit. Než text zapíšete do kroniky, zkontrolujte ho.
        </p>
      </div>
    </div>
  );
}
