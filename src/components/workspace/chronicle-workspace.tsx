"use client";

import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import type { UIMessage } from "ai";
import { cn } from "@/lib/utils";
import {
  CHAT_TOOL_LABELS,
  type ChronicleEvent,
  type ChronicleUIMessage,
} from "@/lib/chronicle-chat";
import {
  awaitsWebsiteRead,
  chronicleStartsHere,
  type ChatTrigger,
} from "@/lib/chat-parts";
import { SETUP_TOOL_LABELS } from "@/lib/setup-chat";
import { ChatPanel } from "./chat-panel";
import {
  ChronicleDocument,
  type GenerationState,
  type WorkspaceEntry,
} from "./chronicle-document";
import { SidebarToggle } from "./app-sidebar";
import { useChronicleList } from "./chronicle-list-context";

/** How often a chat that went on early asks whether the website is read. */
const WEBSITE_POLL_MS = 15_000;

/** The new-chronicle conversation moves into the chronicle, so its steps keep their labels. */
const TOOL_LABELS = { ...SETUP_TOOL_LABELS, ...CHAT_TOOL_LABELS };

type MobileView = "chat" | "chronicle";

function suggestions(year: number): string[] {
  return [
    `Co už o roce ${year} víme?`,
    `Stáhni veřejné údaje za rok ${year}`,
    "Chci doplnit, co se v obci dělo",
    "Napiš celou kroniku",
  ];
}

export function ChronicleWorkspace({
  initialEntry,
  initialMessages,
  turnRunning = false,
}: {
  initialEntry: WorkspaceEntry;
  initialMessages: ChronicleUIMessage[];
  /** Dalimil is still answering the last message on the server. */
  turnRunning?: boolean;
}) {
  const { refresh } = useChronicleList();
  const [entry, setEntry] = useState(initialEntry);
  const [generation, setGeneration] = useState<GenerationState | null>(null);
  const [mobileView, setMobileView] = useState<MobileView>("chat");
  // A chronicle created in the new-chronicle conversation: Dalimil starts
  // gathering its sources on his own (decided once, on the first render).
  const [startWith] = useState<ChatTrigger | null>(() =>
    chronicleStartsHere(initialMessages) ? { kind: "chronicle-created" } : null,
  );

  const handleEvent = useCallback(
    (event: ChronicleEvent) => {
      switch (event.kind) {
        case "generation-started":
          setGeneration({ steps: ["Připravuji podklady"], characters: 0 });
          setMobileView("chronicle");
          void refresh();
          break;
        case "generation-step":
          setGeneration((g) =>
            g
              ? {
                  ...g,
                  steps:
                    g.steps[g.steps.length - 1] === event.label
                      ? g.steps
                      : [...g.steps, event.label],
                  totalSteps: event.totalSteps ?? g.totalSteps,
                }
              : g,
          );
          break;
        case "generation-text":
          setGeneration((g) =>
            g ? { ...g, characters: g.characters + event.text.length } : g,
          );
          break;
        case "generation-finished":
          setGeneration(null);
          if (!event.ok) {
            toast.error("Kroniku se nepodařilo dopsat", {
              description: event.error,
            });
          }
          void refresh();
          break;
        case "content-updated":
          setEntry((e) => ({ ...e, content: event.content }));
          void refresh();
          break;
      }
    },
    [refresh],
  );

  const handleData = useCallback(
    (part: { type: string; data: unknown }) => {
      if (part.type === "data-chronicle") {
        handleEvent(part.data as ChronicleEvent);
      }
    },
    [handleEvent],
  );

  const reloadMessages = useCallback(async () => {
    const res = await fetch(`/api/chronicle/entries/${entry.id}/chat`);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      messages?: UIMessage[];
      turnRunning?: boolean;
    };
    return data.messages
      ? { messages: data.messages, turnRunning: data.turnRunning }
      : null;
  }, [entry.id]);

  const handleTurnFinished = useCallback(() => {
    setGeneration(null);
    void refresh();
  }, [refresh]);

  const websiteWatch = useMemo(
    () => ({
      active: awaitsWebsiteRead,
      ready: async () => {
        const res = await fetch(`/api/chronicle/entries/${entry.id}/website`);
        if (!res.ok) return false;
        const { status } = (await res.json()) as { status?: string };
        return status === "completed" || status === "failed";
      },
      trigger: { kind: "website-read" } as const,
      intervalMs: WEBSITE_POLL_MS,
    }),
    [entry.id],
  );

  const handleEntryChange = useCallback((patch: Partial<WorkspaceEntry>) => {
    setEntry((e) => ({ ...e, ...patch }));
  }, []);

  // An empty chronicle stays out of sight (but mounted, so text written
  // from elsewhere still shows up) until something is written in it.
  const showDocument = entry.content.trim() !== "" || generation !== null;
  const view: MobileView = showDocument ? mobileView : "chat";

  return (
    <div className="flex h-dvh min-h-0 flex-col">
      {/* Small screens: menu + switch between chat and chronicle */}
      <div className="flex shrink-0 items-center gap-2 border-b px-2 py-1.5 lg:hidden">
        <SidebarToggle />
        {showDocument && (
          <div
            className="bg-muted ml-auto flex rounded-lg p-0.5"
            role="tablist"
          >
            {(["chat", "chronicle"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={view === tab}
                onClick={() => setMobileView(tab)}
                className={cn(
                  "rounded-md px-3 py-1 text-sm",
                  view === tab
                    ? "bg-background shadow-sm"
                    : "text-muted-foreground",
                )}
              >
                {tab === "chat" ? "Rozhovor" : "Kronika"}
                {tab === "chronicle" && generation && " …"}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-1">
        <section
          aria-label="Rozhovor s Dalimilem"
          className={cn(
            "min-w-0 flex-1",
            view === "chat" ? "flex" : "hidden",
            "lg:flex",
          )}
        >
          <div className="h-full w-full">
            <ChatPanel
              api={`/api/chronicle/entries/${entry.id}/chat`}
              initialMessages={initialMessages}
              turnRunning={turnRunning}
              uploadsEnabled
              uploadMunicipalityId={entry.municipalityId ?? null}
              toolLabels={TOOL_LABELS}
              startWith={startWith}
              watch={websiteWatch}
              emptyState={
                <>
                  <h2 className="font-serif text-2xl font-semibold">
                    Kronika za rok {entry.year}
                  </h2>
                  <p className="text-muted-foreground mt-2 max-w-prose leading-relaxed">
                    Napište, s čím chcete pomoct. Dalimil umí stáhnout veřejné
                    údaje, zeptá se na to, co se v obci dělo, a kroniku sepíše.
                    Text kroniky můžete kdykoli upravit i sami.
                  </p>
                </>
              }
              suggestions={suggestions(entry.year)}
              onData={handleData}
              onTurnFinished={handleTurnFinished}
              reloadMessages={reloadMessages}
            />
          </div>
        </section>

        <section
          aria-label="Text kroniky"
          hidden={!showDocument}
          className={cn(
            "min-w-0 flex-1 border-l lg:max-w-[52rem] lg:min-w-[26rem] lg:flex-[1.15]",
            view === "chronicle" ? "block" : "hidden",
            "lg:block",
          )}
        >
          <ChronicleDocument
            entry={entry}
            generation={generation}
            onEntryChange={handleEntryChange}
            onListChanged={() => void refresh()}
          />
        </section>
      </div>
    </div>
  );
}
