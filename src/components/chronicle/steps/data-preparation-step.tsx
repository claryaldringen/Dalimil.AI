"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Loader2,
  Send,
  SkipForward,
  Sparkles,
  Check,
  Play,
  Bot,
  User,
  ArrowUp,
} from "lucide-react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";
import type { UIMessage } from "ai";

interface CoverageSection {
  id: string;
  name: string;
  status: "complete" | "partial" | "empty";
  itemCount: number;
}

interface DataPreparationStepProps {
  initialYear: number;
  onYearChange: (year: number) => void;
  onReady: (preparationId: string) => void;
  onSkip: () => void;
}

/** Auto-fetch tool steps with Czech labels. */
const TOOL_STEPS = [
  { tool: "fetchWikipediaEvents", label: "Stahování událostí z Wikipedie" },
  { tool: "fetchWeather", label: "Stahování počasí" },
  { tool: "fetchElectionResults", label: "Stahování volebních výsledků" },
  { tool: "fetchBudget", label: "Stahování rozpočtu obce" },
  { tool: "analyzeCrawledData", label: "Analýza pokrytí sekcí" },
] as const;

function getYearOptions(): number[] {
  const currentYear = new Date().getFullYear();
  const years: number[] = [];
  for (let y = currentYear - 1; y >= currentYear - 10; y--) {
    years.push(y);
  }
  return years;
}

// ─── Avatar ──────────────────────────────────────────────────────────────────

function MessageAvatar({ role }: { role: "user" | "assistant" }) {
  return (
    <div
      className={cn(
        "flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
        role === "assistant"
          ? "bg-primary text-primary-foreground"
          : "bg-muted text-muted-foreground",
      )}
    >
      {role === "assistant" ? (
        <Bot className="h-4 w-4" />
      ) : (
        <User className="h-4 w-4" />
      )}
    </div>
  );
}

// ─── Typing indicator ────────────────────────────────────────────────────────

function TypingIndicator() {
  return (
    <div className="flex items-start gap-3">
      <MessageAvatar role="assistant" />
      <div className="flex items-center gap-1 pt-1.5">
        <span className="bg-muted-foreground/60 h-2 w-2 animate-bounce rounded-full [animation-delay:0ms]" />
        <span className="bg-muted-foreground/60 h-2 w-2 animate-bounce rounded-full [animation-delay:150ms]" />
        <span className="bg-muted-foreground/60 h-2 w-2 animate-bounce rounded-full [animation-delay:300ms]" />
      </div>
    </div>
  );
}

// ─── Year Selection Screen ───────────────────────────────────────────────────

function YearSelectionScreen({
  year,
  onYearChange,
  onStart,
  onSkip,
}: {
  year: number;
  onYearChange: (year: number) => void;
  onStart: () => void;
  onSkip: () => void;
}) {
  const yearOptions = useMemo(() => getYearOptions(), []);

  return (
    <div className="flex flex-col items-center gap-6 py-8">
      <div className="text-center">
        <h2 className="text-lg font-semibold">Příprava dat pro kroniku</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          AI agent automaticky stáhne dostupná data a pak se vás postupně zeptá
          na chybějící informace.
        </p>
      </div>

      <div className="flex items-center gap-3">
        <label htmlFor="year-select" className="text-sm font-medium">
          Rok kroniky:
        </label>
        <Select
          value={String(year)}
          onValueChange={(v) => onYearChange(Number(v))}
        >
          <SelectTrigger id="year-select" className="w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {yearOptions.map((y) => (
              <SelectItem key={y} value={String(y)}>
                {y}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex items-center gap-3">
        <Button onClick={onStart}>
          <Play className="mr-2 h-4 w-4" />
          Začít přípravu
        </Button>
        <Button variant="outline" onClick={onSkip}>
          <SkipForward className="mr-2 h-4 w-4" />
          Přeskočit přípravu
        </Button>
      </div>
    </div>
  );
}

// ─── Auto-Fetch Phase ────────────────────────────────────────────────────────

interface AutoFetchResult {
  preparationId: string;
  coverage: CoverageSection[];
  coverageContext: string;
}

function useAutoFetch(
  year: number,
  onComplete: (result: AutoFetchResult) => void,
) {
  const [completedTools, setCompletedTools] = useState<Set<string>>(new Set());
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasStarted = useRef(false);

  useEffect(() => {
    if (hasStarted.current) return;
    hasStarted.current = true;

    const abortController = new AbortController();

    (async () => {
      try {
        const response = await fetch("/api/chronicle/prepare/auto-fetch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ year }),
          signal: abortController.signal,
        });

        if (!response.ok) {
          setError(`Chyba serveru: ${response.status}`);
          return;
        }

        const reader = response.body?.getReader();
        if (!reader) return;

        const decoder = new TextDecoder();
        let buffer = "";
        let coverage: CoverageSection[] = [];
        let preparationId = "";

        // Build coverage context string for the chat model
        const contextParts: string[] = [];

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            if (!line.startsWith("data: ")) continue;
            const jsonStr = line.slice(6).trim();
            if (!jsonStr) continue;

            try {
              const event = JSON.parse(jsonStr);

              if (event.step && event.status === "running") {
                setActiveTool(event.step);
              }

              if (event.step && event.status === "done") {
                setCompletedTools((prev) => new Set([...prev, event.step]));
                setActiveTool(null);
                contextParts.push(
                  `${event.step}: completed` +
                    (event.created != null
                      ? ` (${event.created} items created)`
                      : ""),
                );
              }

              if (event.step && event.status === "error") {
                setCompletedTools((prev) => new Set([...prev, event.step]));
                setActiveTool(null);
                contextParts.push(
                  `${event.step}: error — ${event.message ?? "unknown"}`,
                );
              }

              if (event.type === "coverage") {
                coverage = event.sections;
                contextParts.push(
                  `\nSection coverage:\n` +
                    event.sections
                      .map(
                        (s: CoverageSection) =>
                          `- ${s.name}: ${s.status} (${s.itemCount} items)`,
                      )
                      .join("\n"),
                );
              }

              if (event.type === "complete") {
                preparationId = event.preparationId;
              }
            } catch {
              // Skip malformed JSON lines
            }
          }
        }

        if (preparationId) {
          onComplete({
            preparationId,
            coverage,
            coverageContext: contextParts.join("\n"),
          });
        }
      } catch (e) {
        if ((e as Error).name !== "AbortError") {
          setError(e instanceof Error ? e.message : String(e));
        }
      }
    })();

    return () => abortController.abort();
  }, [year, onComplete]);

  const progressPercent = useMemo(() => {
    let done = 0;
    for (const step of TOOL_STEPS) {
      if (completedTools.has(step.tool)) done++;
    }
    if (activeTool && TOOL_STEPS.some((s) => s.tool === activeTool)) {
      return Math.round(((done + 0.5) / TOOL_STEPS.length) * 100);
    }
    return Math.round((done / TOOL_STEPS.length) * 100);
  }, [completedTools, activeTool]);

  return { completedTools, activeTool, progressPercent, error };
}

function AutoFetchScreen({
  year,
  onComplete,
}: {
  year: number;
  onComplete: (result: AutoFetchResult) => void;
}) {
  const { completedTools, activeTool, progressPercent, error } = useAutoFetch(
    year,
    onComplete,
  );

  return (
    <div className="flex flex-col items-center gap-6 py-8">
      <div className="text-center">
        <h2 className="text-lg font-semibold">Stahování dat</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Automaticky stahuji dostupná data pro kroniku za rok {year}.
        </p>
      </div>

      <div className="w-full max-w-md space-y-3">
        <Progress value={progressPercent} className="h-1.5" />
        <div className="space-y-1">
          {TOOL_STEPS.map((step) => {
            const isDone = completedTools.has(step.tool);
            const isActive = activeTool === step.tool;
            return (
              <div
                key={step.tool}
                className={cn(
                  "flex items-center gap-2 text-sm",
                  isDone
                    ? "text-foreground"
                    : isActive
                      ? "text-foreground font-medium"
                      : "text-muted-foreground",
                )}
              >
                {isDone ? (
                  <Check className="h-3.5 w-3.5 text-green-600" />
                ) : isActive ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <span className="h-3.5 w-3.5" />
                )}
                <span>{step.label}</span>
              </div>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="w-full max-w-md rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
          {error}
        </div>
      )}
    </div>
  );
}

// ─── Chat Screen ─────────────────────────────────────────────────────────────

const transportCtxMap = new WeakMap<
  DefaultChatTransport<UIMessage>,
  { preparationId: string }
>();

function createTransport(
  year: number,
  preparationId: string,
  coverageContext: string,
) {
  const transport = new DefaultChatTransport({
    api: "/api/chronicle/prepare",
    body: () => ({
      year,
      preparationId:
        transportCtxMap.get(transport)?.preparationId ?? preparationId,
      coverageContext,
    }),
  });
  transportCtxMap.set(transport, { preparationId });
  return transport;
}

function DataPreparationChat({
  year,
  preparationId,
  initialCoverage,
  coverageContext,
  onReady,
  onSkip,
}: {
  year: number;
  preparationId: string;
  initialCoverage: CoverageSection[];
  coverageContext: string;
  onReady: (preparationId: string) => void;
  onSkip: () => void;
}) {
  const [userInput, setUserInput] = useState("");
  const chatContainerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const hasSentInitial = useRef(false);

  const [transport] = useState(() =>
    createTransport(year, preparationId, coverageContext),
  );

  const { messages, sendMessage, status, error } = useChat({ transport });
  const isProcessing = status === "submitted" || status === "streaming";

  // Send initial message to start Phase 2
  useEffect(() => {
    if (!hasSentInitial.current) {
      hasSentInitial.current = true;
      // Build a context message summarizing what was fetched
      const emptyOrPartial = initialCoverage
        .filter((s) => s.status !== "complete")
        .map((s) => s.name);
      const text =
        emptyOrPartial.length > 0
          ? `Data byla automaticky stažena. Zbývá doplnit informace pro tyto sekce: ${emptyOrPartial.join(", ")}. Začni se ptát.`
          : `Data byla automaticky stažena. Zeptej se, jestli chci něco doplnit.`;
      sendMessage({ text });
    }
  }, [sendMessage, initialCoverage]);

  // Auto-scroll
  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop =
        chatContainerRef.current.scrollHeight;
    }
  }, [messages]);

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 200)}px`;
    }
  }, [userInput]);

  const handleSend = useCallback(() => {
    const text = userInput.trim();
    if (!text || isProcessing) return;
    setUserInput("");
    sendMessage({ text });
    if (textareaRef.current) textareaRef.current.style.height = "auto";
  }, [userInput, isProcessing, sendMessage]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend],
  );

  // Filter out the initial trigger message
  const visibleMessages = useMemo(
    () =>
      messages.filter((msg) => {
        if (
          msg.role === "user" &&
          msg.parts?.some(
            (p) =>
              p.type === "text" &&
              p.text.startsWith("Data byla automaticky stažena"),
          )
        ) {
          return false;
        }
        return true;
      }),
    [messages],
  );

  const renderMessageContent = (msg: UIMessage) => {
    const elements: React.ReactNode[] = [];
    for (let i = 0; i < msg.parts.length; i++) {
      const part = msg.parts[i];
      if (part.type === "text" && part.text.trim()) {
        elements.push(
          <div
            key={i}
            className={cn(
              "prose prose-sm dark:prose-invert max-w-none",
              "prose-p:my-1.5 prose-ul:my-1.5 prose-ol:my-1.5 prose-li:my-0.5",
            )}
          >
            <Markdown remarkPlugins={[remarkGfm]}>{part.text}</Markdown>
          </div>,
        );
      }
    }
    return elements;
  };

  const statusDot = (sectionStatus: "complete" | "partial" | "empty") => {
    const colors: Record<string, string> = {
      complete: "bg-green-500",
      partial: "bg-yellow-500",
      empty: "bg-red-500",
    };
    return (
      <span
        className={cn(
          "inline-block h-2.5 w-2.5 rounded-full",
          colors[sectionStatus],
        )}
      />
    );
  };

  return (
    <div className="flex gap-6">
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Messages */}
        <div
          ref={chatContainerRef}
          className="flex-1 space-y-6 overflow-y-auto px-2 py-4"
          style={{ maxHeight: "500px", minHeight: "300px" }}
        >
          {visibleMessages.map((msg) => (
            <div key={msg.id} className="flex items-start gap-3">
              <MessageAvatar role={msg.role as "user" | "assistant"} />
              <div className="min-w-0 flex-1 pt-0.5">
                <p className="text-muted-foreground mb-1 text-xs font-medium">
                  {msg.role === "assistant" ? "Dalimil" : "Vy"}
                </p>
                <div>{renderMessageContent(msg)}</div>
              </div>
            </div>
          ))}

          {isProcessing && <TypingIndicator />}
        </div>

        {/* Error */}
        {error && (
          <div className="mx-2 mt-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
            <p>{error.message}</p>
          </div>
        )}

        {/* Input */}
        <div className="mt-4 px-2">
          <div className="border-input bg-background focus-within:ring-ring/20 relative flex items-end rounded-2xl border shadow-sm focus-within:ring-2">
            <textarea
              ref={textareaRef}
              value={userInput}
              onChange={(e) => setUserInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Napište zprávu..."
              disabled={isProcessing}
              rows={1}
              className="placeholder:text-muted-foreground max-h-[200px] min-h-[44px] w-full resize-none bg-transparent py-3 pr-12 pl-4 text-sm outline-none disabled:opacity-50"
            />
            <button
              onClick={handleSend}
              disabled={!userInput.trim() || isProcessing}
              className={cn(
                "absolute right-2 bottom-2 flex h-8 w-8 items-center justify-center rounded-lg transition-colors",
                userInput.trim() && !isProcessing
                  ? "bg-primary text-primary-foreground hover:bg-primary/90"
                  : "text-muted-foreground/40 cursor-not-allowed",
              )}
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Actions */}
        <div className="mt-4 flex items-center justify-center gap-3 px-2">
          <Button onClick={() => onReady(preparationId)}>
            <Sparkles className="mr-2 h-4 w-4" />
            Generovat kroniku
          </Button>
          <Button variant="outline" onClick={onSkip}>
            <SkipForward className="mr-2 h-4 w-4" />
            Přeskočit přípravu
          </Button>
        </div>
      </div>

      {/* Coverage panel */}
      {initialCoverage.length > 0 && (
        <div className="w-64 shrink-0 pt-4">
          <h3 className="mb-3 text-sm font-semibold">Pokrytí sekcí</h3>
          <div className="space-y-2">
            {initialCoverage.map((section) => (
              <div
                key={section.id}
                className="flex items-center justify-between rounded-md border px-3 py-2"
              >
                <div className="flex items-center gap-2">
                  {statusDot(section.status)}
                  <span className="text-sm">{section.name}</span>
                </div>
                <span className="text-muted-foreground text-xs">
                  {section.itemCount}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Main Component ──────────────────────────────────────────────────────────

type Phase = "year-select" | "auto-fetch" | "chat";

export function DataPreparationStep({
  initialYear,
  onYearChange,
  onReady,
  onSkip,
}: DataPreparationStepProps) {
  const [selectedYear, setSelectedYear] = useState(initialYear);
  const [phase, setPhase] = useState<Phase>("year-select");
  const [autoFetchResult, setAutoFetchResult] =
    useState<AutoFetchResult | null>(null);

  const handleYearChange = useCallback(
    (year: number) => {
      setSelectedYear(year);
      onYearChange(year);
    },
    [onYearChange],
  );

  const handleStart = useCallback(() => {
    setPhase("auto-fetch");
  }, []);

  const handleAutoFetchComplete = useCallback((result: AutoFetchResult) => {
    setAutoFetchResult(result);
    setPhase("chat");
  }, []);

  if (phase === "year-select") {
    return (
      <YearSelectionScreen
        year={selectedYear}
        onYearChange={handleYearChange}
        onStart={handleStart}
        onSkip={onSkip}
      />
    );
  }

  if (phase === "auto-fetch") {
    return (
      <AutoFetchScreen
        year={selectedYear}
        onComplete={handleAutoFetchComplete}
      />
    );
  }

  if (!autoFetchResult) return null;

  return (
    <DataPreparationChat
      year={selectedYear}
      preparationId={autoFetchResult.preparationId}
      initialCoverage={autoFetchResult.coverage}
      coverageContext={autoFetchResult.coverageContext}
      onReady={onReady}
      onSkip={onSkip}
    />
  );
}
