"use client";

import { useCallback, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { ChronicleEvent, ChronicleUIMessage } from "@/lib/chronicle-chat";
import { ChatPanel } from "./chat-panel";
import {
  ChronicleDocument,
  type GenerationState,
  type WorkspaceEntry,
} from "./chronicle-document";
import { SidebarToggle } from "./app-sidebar";
import { useChronicleList } from "./chronicle-list-context";

type MobileView = "chat" | "chronicle";

export function ChronicleWorkspace({
  initialEntry,
  initialMessages,
}: {
  initialEntry: WorkspaceEntry;
  initialMessages: ChronicleUIMessage[];
}) {
  const { refresh } = useChronicleList();
  const [entry, setEntry] = useState(initialEntry);
  const [generation, setGeneration] = useState<GenerationState | null>(null);
  const [fetchLog, setFetchLog] = useState<{ label: string; ok: boolean }[]>(
    [],
  );
  const [mobileView, setMobileView] = useState<MobileView>("chat");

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
        case "fetch-progress":
          setFetchLog((log) => [
            ...log.filter((l) => l.label !== event.label),
            { label: event.label, ok: event.ok },
          ]);
          break;
      }
    },
    [refresh],
  );

  const handleTurnFinished = useCallback(() => {
    setGeneration(null);
    setFetchLog([]);
    void refresh();
  }, [refresh]);

  const handleEntryChange = useCallback((patch: Partial<WorkspaceEntry>) => {
    setEntry((e) => ({ ...e, ...patch }));
  }, []);

  return (
    <div className="flex h-dvh min-h-0 flex-col">
      {/* Small screens: menu + switch between chat and chronicle */}
      <div className="flex shrink-0 items-center gap-2 border-b px-2 py-1.5 lg:hidden">
        <SidebarToggle />
        <div className="bg-muted ml-auto flex rounded-lg p-0.5" role="tablist">
          {(["chat", "chronicle"] as const).map((view) => (
            <button
              key={view}
              type="button"
              role="tab"
              aria-selected={mobileView === view}
              onClick={() => setMobileView(view)}
              className={cn(
                "rounded-md px-3 py-1 text-sm",
                mobileView === view
                  ? "bg-background shadow-sm"
                  : "text-muted-foreground",
              )}
            >
              {view === "chat" ? "Rozhovor" : "Kronika"}
              {view === "chronicle" && generation && " …"}
            </button>
          ))}
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <section
          aria-label="Rozhovor s Dalimilem"
          className={cn(
            "min-w-0 flex-1",
            mobileView === "chat" ? "flex" : "hidden",
            "lg:flex",
          )}
        >
          <div className="h-full w-full">
            <ChatPanel
              entryId={entry.id}
              year={entry.year}
              initialMessages={initialMessages}
              fetchLog={fetchLog}
              onEvent={handleEvent}
              onTurnFinished={handleTurnFinished}
              uploadsEnabled
            />
          </div>
        </section>

        <section
          aria-label="Text kroniky"
          className={cn(
            "min-w-0 flex-1 border-l lg:max-w-[52rem] lg:min-w-[26rem] lg:flex-[1.15]",
            mobileView === "chronicle" ? "block" : "hidden",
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
