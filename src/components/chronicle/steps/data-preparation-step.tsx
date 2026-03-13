"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2, Send, SkipForward, Sparkles } from "lucide-react";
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
  year: number;
  onReady: (preparationId: string) => void;
  onSkip: () => void;
}

// Module-level mutable bags keyed by transport instance.
// This avoids React compiler issues with refs/state mutation during render.
const transportCtxMap = new WeakMap<
  DefaultChatTransport<UIMessage>,
  { preparationId: string | null; setPreparationId: (id: string) => void }
>();

function createTransport(year: number, setPreparationId: (id: string) => void) {
  const transport = new DefaultChatTransport({
    api: "/api/chronicle/prepare",
    body: () => ({
      year,
      preparationId: transportCtxMap.get(transport)?.preparationId ?? null,
    }),
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await globalThis.fetch(input, init);
      const prepId = response.headers.get("X-Preparation-Id");
      const ctx = transportCtxMap.get(transport);
      if (prepId && ctx && !ctx.preparationId) {
        ctx.preparationId = prepId;
        ctx.setPreparationId(prepId);
      }
      return response;
    },
  });
  transportCtxMap.set(transport, { preparationId: null, setPreparationId });
  return transport;
}

export function DataPreparationStep({
  year,
  onReady,
  onSkip,
}: DataPreparationStepProps) {
  const [preparationId, setPreparationId] = useState<string | null>(null);
  // Coverage and completion status are derived from messages, not stored in state
  const [userInput, setUserInput] = useState("");
  const chatContainerRef = useRef<HTMLDivElement>(null);
  const hasSentInitial = useRef(false);

  // Create transport once (stable per mount)
  const [transport] = useState(() => createTransport(year, setPreparationId));

  // Keep the mutable bag in sync with React state
  useEffect(() => {
    const ctx = transportCtxMap.get(transport);
    if (ctx) ctx.preparationId = preparationId;
  }, [transport, preparationId]);

  const { messages, sendMessage, status } = useChat({ transport });

  const isProcessing = status === "submitted" || status === "streaming";

  // Auto-send initial message to trigger agent
  useEffect(() => {
    if (!hasSentInitial.current) {
      hasSentInitial.current = true;
      sendMessage({ text: `Připrav data pro kroniku za rok ${year}.` });
    }
  }, [year, sendMessage]);

  // Derive coverage data and completion flag from messages
  const { coverage, hasCompletedCoverage } = useMemo(() => {
    let latestCoverage: CoverageSection[] = [];
    let completed = false;
    for (const msg of messages) {
      if (msg.role === "assistant" && msg.parts) {
        for (const part of msg.parts) {
          if (
            part.type === "dynamic-tool" &&
            (part.toolName === "getSectionCoverage" ||
              part.toolName === "analyzeCrawledData") &&
            part.state === "output-available" &&
            part.output &&
            typeof part.output === "object" &&
            "sections" in part.output &&
            Array.isArray((part.output as { sections: unknown }).sections)
          ) {
            latestCoverage = (part.output as { sections: CoverageSection[] })
              .sections;
            if (part.toolName === "getSectionCoverage") {
              completed = true;
            }
          }
        }
      }
    }
    return { coverage: latestCoverage, hasCompletedCoverage: completed };
  }, [messages]);

  // Auto-scroll chat to bottom
  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop =
        chatContainerRef.current.scrollHeight;
    }
  }, [messages]);

  const handleSend = useCallback(() => {
    const text = userInput.trim();
    if (!text || isProcessing) return;
    setUserInput("");
    sendMessage({ text });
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

  const handleGenerateChronicle = useCallback(() => {
    if (preparationId) {
      onReady(preparationId);
    }
  }, [preparationId, onReady]);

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

  // Render visible parts of a message (text and tool status)
  const renderMessageContent = (msg: UIMessage) => {
    const elements: React.ReactNode[] = [];

    for (let i = 0; i < msg.parts.length; i++) {
      const part = msg.parts[i];

      if (part.type === "text" && part.text.trim()) {
        elements.push(
          <div key={i} className="prose prose-sm max-w-none">
            <Markdown remarkPlugins={[remarkGfm]}>{part.text}</Markdown>
          </div>,
        );
      }

      if (part.type === "dynamic-tool") {
        const isToolLoading =
          part.state === "input-streaming" || part.state === "input-available";
        elements.push(
          <div
            key={i}
            className="text-muted-foreground flex items-center gap-2 text-xs"
          >
            {isToolLoading ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <span className="text-green-600">&#10003;</span>
            )}
            <span>{part.toolName}</span>
          </div>,
        );
      }
    }

    return elements;
  };

  return (
    <div className="flex gap-6">
      {/* Chat panel — left */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="mb-4">
          <h2 className="text-lg font-semibold">Příprava dat</h2>
          <p className="text-muted-foreground text-sm">
            AI agent připravuje podklady pro kroniku za rok {year}.
          </p>
        </div>

        {/* Messages */}
        <div
          ref={chatContainerRef}
          className="flex-1 space-y-4 overflow-y-auto rounded-lg border p-4"
          style={{ maxHeight: "500px", minHeight: "300px" }}
        >
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={cn(
                "flex",
                msg.role === "user" ? "justify-end" : "justify-start",
              )}
            >
              <div
                className={cn(
                  "max-w-[85%] rounded-lg px-4 py-2",
                  msg.role === "user"
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted",
                )}
              >
                {renderMessageContent(msg)}
              </div>
            </div>
          ))}

          {/* Loading indicator when processing */}
          {isProcessing && (
            <div className="flex justify-start">
              <div className="bg-muted flex items-center gap-2 rounded-lg px-4 py-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span className="text-muted-foreground text-sm">
                  Agent pracuje...
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Input area */}
        <div className="mt-3 flex gap-2">
          <Input
            value={userInput}
            onChange={(e) => setUserInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Napište zprávu..."
            disabled={isProcessing}
          />
          <Button
            size="icon"
            onClick={handleSend}
            disabled={!userInput.trim() || isProcessing}
          >
            <Send className="h-4 w-4" />
          </Button>
        </div>

        {/* Action buttons */}
        <div className="mt-4 flex items-center gap-3">
          <Button
            onClick={handleGenerateChronicle}
            disabled={!hasCompletedCoverage || !preparationId}
          >
            <Sparkles className="mr-2 h-4 w-4" />
            Generovat kroniku
          </Button>
          <Button variant="outline" onClick={onSkip}>
            <SkipForward className="mr-2 h-4 w-4" />
            Přeskočit přípravu
          </Button>
        </div>
      </div>

      {/* Coverage panel — right */}
      {coverage.length > 0 && (
        <div className="w-64 shrink-0">
          <h3 className="mb-3 text-sm font-semibold">Pokrytí sekcí</h3>
          <div className="space-y-2">
            {coverage.map((section) => (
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
