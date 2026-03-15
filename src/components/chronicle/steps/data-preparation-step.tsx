"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { ProgressBar } from "@/components/ui/progress-bar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import {
  SkipForward,
  Sparkles,
  Play,
  Bot,
  User,
  ArrowUp,
  Loader2,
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
  onSectionIdsChange: (sectionIds: string[]) => void;
  onReady: (preparationId: string) => void;
  onSkip: () => void;
}

// TOOL_STEPS removed — progress is now driven by server events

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

interface SectionOption {
  id: string;
  name: string;
  description: string;
  children?: SectionOption[];
}

function YearSelectionScreen({
  year,
  onYearChange,
  onSectionIdsChange,
  onStart,
  onSkip,
}: {
  year: number;
  onYearChange: (year: number) => void;
  onSectionIdsChange: (ids: string[]) => void;
  onStart: () => void;
  onSkip: () => void;
}) {
  const yearOptions = useMemo(() => getYearOptions(), []);
  const [sections, setSections] = useState<SectionOption[]>([]);
  const [sectionsLoading, setSectionsLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const collectAllIds = (secs: SectionOption[]): string[] => {
    const ids: string[] = [];
    for (const s of secs) {
      ids.push(s.id);
      if (s.children?.length) {
        for (const c of s.children) ids.push(c.id);
      }
    }
    return ids;
  };

  useEffect(() => {
    fetch("/api/chronicle/sections")
      .then((res) => res.json())
      .then((data: SectionOption[]) => {
        setSections(data);
        setSelectedIds(new Set(collectAllIds(data)));
      })
      .catch(() => {})
      .finally(() => setSectionsLoading(false));
  }, []);

  // Sync selected IDs to parent — in a separate effect to avoid setState-during-render
  useEffect(() => {
    if (selectedIds.size > 0) {
      onSectionIdsChange([...selectedIds]);
    }
  }, [selectedIds, onSectionIdsChange]);

  const toggleSection = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const section = sections.find((s) => s.id === id);
      const child = !section
        ? sections.flatMap((s) => s.children ?? []).find((c) => c.id === id)
        : null;

      if (next.has(id)) {
        next.delete(id);
        if (section?.children) {
          for (const c of section.children) next.delete(c.id);
        }
      } else {
        next.add(id);
        if (section?.children) {
          for (const c of section.children) next.add(c.id);
        }
        if (child) {
          const parent = sections.find((s) =>
            s.children?.some((c) => c.id === id),
          );
          if (parent) next.add(parent.id);
        }
      }

      return next;
    });
  };

  const toggleAll = () => {
    const allIds = collectAllIds(sections);
    if (selectedIds.size === allIds.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(allIds));
    }
  };

  return (
    <div className="flex flex-col items-center gap-6 py-8">
      <div className="text-center">
        <h2 className="text-lg font-semibold">Příprava dat pro kroniku</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Vyberte rok a sekce, pro které chcete připravit a vygenerovat kroniku.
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

      {sectionsLoading ? (
        <div className="text-muted-foreground flex items-center gap-2 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" />
          Načítám sekce…
        </div>
      ) : (
        <div className="w-full max-w-md space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium">Sekce ke generování</h3>
            <Button
              variant="ghost"
              size="sm"
              onClick={toggleAll}
              className="text-xs"
            >
              {selectedIds.size === collectAllIds(sections).length
                ? "Odznačit vše"
                : "Vybrat vše"}
            </Button>
          </div>
          <div className="grid gap-1.5">
            {sections.map((section) => (
              <div key={section.id}>
                <label className="hover:bg-muted/50 flex items-start gap-3 rounded-md border p-2.5 transition-colors">
                  <Checkbox
                    checked={selectedIds.has(section.id)}
                    onCheckedChange={() => toggleSection(section.id)}
                    className="mt-0.5"
                  />
                  <div className="min-w-0">
                    <span className="text-sm font-medium">{section.name}</span>
                    <p className="text-muted-foreground text-xs">
                      {section.description}
                    </p>
                  </div>
                </label>
                {section.children?.length && selectedIds.has(section.id) ? (
                  <div className="mt-1 ml-8 grid gap-1">
                    {section.children.map((child) => (
                      <label
                        key={child.id}
                        className="hover:bg-muted/50 flex items-start gap-2.5 rounded-md p-2 transition-colors"
                      >
                        <Checkbox
                          checked={selectedIds.has(child.id)}
                          onCheckedChange={() => toggleSection(child.id)}
                          className="mt-0.5"
                        />
                        <span className="text-xs">{child.name}</span>
                      </label>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center gap-3">
        <Button onClick={onStart} disabled={selectedIds.size === 0}>
          <Play className="mr-2 h-4 w-4" />
          Začít přípravu ({selectedIds.size})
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

const STEP_LABELS: Record<string, string> = {
  init: "Kontroluji dostupná data…",
  wikipedia: "Stahuji události z Wikipedie…",
  weather: "Stahuji data o počasí…",
  elections: "Stahuji volební výsledky…",
  budget: "Stahuji rozpočet obce…",
  population: "Stahuji demografická data z ČSÚ…",
  munipolis: "Stahuji Munipolis oznámení…",
  finalize: "Vyhodnocuji pokrytí sekcí…",
};

async function callStep(year: number, step: string, preparationId?: string) {
  const res = await fetch("/api/chronicle/prepare/auto-fetch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ year, step, preparationId }),
  });
  if (!res.ok) throw new Error(`Server error: ${res.status}`);
  return res.json();
}

function AutoFetchScreen({
  year,
  onComplete,
}: {
  year: number;
  onComplete: (result: AutoFetchResult) => void;
}) {
  const [message, setMessage] = useState("Kontroluji dostupná data…");
  const [progress, setProgress] = useState(5);
  const [error, setError] = useState<string | null>(null);
  const hasStarted = useRef(false);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Slowly creep progress toward a target during long-running steps
  const creepTo = useCallback((target: number) => {
    if (tickRef.current) clearInterval(tickRef.current);
    tickRef.current = setInterval(() => {
      setProgress((prev) => {
        // Approach target asymptotically — never quite reach it
        const remaining = target - prev;
        if (remaining <= 0.5) return prev;
        return prev + remaining * 0.08;
      });
    }, 500);
  }, []);

  const snapTo = useCallback((value: number) => {
    if (tickRef.current) clearInterval(tickRef.current);
    tickRef.current = null;
    setProgress(value);
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (tickRef.current) clearInterval(tickRef.current);
    };
  }, []);

  useEffect(() => {
    if (hasStarted.current) return;
    hasStarted.current = true;

    (async () => {
      try {
        // Step 1: Init — check what's missing
        setMessage(STEP_LABELS.init);
        creepTo(15);
        const initResult = await callStep(year, "init");
        const { preparationId, missing } = initResult as {
          preparationId: string;
          missing: string[];
        };

        if (missing.length === 0) {
          setMessage("Všechna data jsou k dispozici.");
          snapTo(80);
        } else {
          // Step 2: Fetch each missing source sequentially
          const progressPerStep = 65 / missing.length;
          for (let i = 0; i < missing.length; i++) {
            const stepName = missing[i];
            const stepStart = 15 + Math.round(i * progressPerStep);
            const stepEnd = 15 + Math.round((i + 1) * progressPerStep);
            setMessage(STEP_LABELS[stepName] ?? `Stahuji ${stepName}…`);
            snapTo(stepStart);
            creepTo(stepEnd);
            try {
              await callStep(year, stepName, preparationId);
            } catch (e) {
              console.error(`Fetch ${stepName} failed:`, e);
              // Continue with other steps
            }
            snapTo(stepEnd);
          }
        }

        // Step 3: Finalize — compute coverage
        setMessage(STEP_LABELS.finalize);
        snapTo(82);
        creepTo(98);
        const finalResult = await callStep(year, "finalize", preparationId);
        const coverage = finalResult.coverage as CoverageSection[];

        snapTo(100);
        setMessage("Hotovo");

        // Build coverage context for the chat model
        const coverageContext = coverage
          .map((s) => `- ${s.name}: ${s.status} (${s.itemCount} items)`)
          .join("\n");

        onComplete({
          preparationId,
          coverage,
          coverageContext: `Section coverage:\n${coverageContext}`,
        });
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [year, onComplete]);

  return (
    <div className="flex flex-col items-center gap-6 py-12">
      <div className="w-full max-w-md">
        <ProgressBar value={progress} label={message} active={progress < 100} />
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
  onSectionIdsChange,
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
        onSectionIdsChange={onSectionIdsChange}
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
