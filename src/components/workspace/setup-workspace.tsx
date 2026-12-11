"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { UIMessage } from "ai";
import { cn } from "@/lib/utils";
import {
  SETUP_CLIENT_TOOLS,
  SETUP_TOOL_LABELS,
  type SetupEvent,
} from "@/lib/setup-chat";
import {
  ChatPanel,
  type ApprovalConfig,
  type LoadedConversation,
} from "./chat-panel";
import { MunicipalityCard, type SetupMunicipality } from "./municipality-card";
import { SidebarToggle } from "./app-sidebar";
import { useChronicleList } from "./chronicle-list-context";
import { getBrowserLocation } from "./browser-location";

type MobileView = "chat" | "municipality";

/**
 * Covers the time the user spends on the browser's permission prompt;
 * the position search itself is limited to 10 s.
 */
const LOCATION_TIMEOUT_MS = 60_000;

const APPROVALS: Record<string, ApprovalConfig> = {
  confirmMunicipality: {
    title: (input) => {
      const { name, district } = (input ?? {}) as {
        name?: string;
        district?: string | null;
      };
      return [name, district ? `okres ${district}` : null]
        .filter(Boolean)
        .join(", ");
    },
    approveLabel: "Ano, je to naše obec",
    denyLabel: "Ne, jiná obec",
    denyReason: "The user says it is a different municipality.",
    deniedText: "Nepotvrzeno",
  },
};

async function runClientTool(toolName: string): Promise<unknown> {
  if (toolName === "requestLocation") {
    return getBrowserLocation(LOCATION_TIMEOUT_MS);
  }
  throw new Error(`Unknown client tool ${toolName}`);
}

/**
 * The new-chronicle conversation: Dalimil settles the municipality and the
 * year in the chat, the card on the right shows the municipality. When the
 * chronicle is created (or an existing one opened), the user moves into it.
 */
export function SetupWorkspace({
  initialMessages,
  initialMunicipality,
  turnRunning = false,
}: {
  initialMessages: UIMessage[];
  initialMunicipality: SetupMunicipality | null;
  /** Dalimil is still answering the last message on the server. */
  turnRunning?: boolean;
}) {
  const router = useRouter();
  const { refresh } = useChronicleList();
  const [municipality, setMunicipality] = useState(initialMunicipality);
  const [mobileView, setMobileView] = useState<MobileView>("chat");
  /** The chronicle to move into after the turn (created or opened). */
  const nextEntryId = useRef<string | null>(null);

  const handleData = useCallback(
    (part: { type: string; data: unknown }) => {
      if (part.type !== "data-setup") return;
      const event = part.data as SetupEvent;
      switch (event.kind) {
        case "municipality-confirmed":
          setMunicipality({
            ...event.municipality,
            websiteUrl: event.websiteUrl ?? null,
          });
          // A new municipality appears in the sidebar.
          void refresh();
          break;
        case "website-set":
          setMunicipality((m) =>
            m ? { ...m, websiteUrl: event.websiteUrl } : m,
          );
          break;
        case "chronicle-created":
        case "open-chronicle":
          nextEntryId.current = event.entryId;
          break;
      }
    },
    [refresh],
  );

  const handleTurnFinished = useCallback(
    ({ completed }: { completed: boolean }) => {
      const id = nextEntryId.current;
      nextEntryId.current = null;
      // The sidebar lists the new chronicle being set up, then the created
      // one. After an error or Stop the conversation may not have moved into
      // the chronicle yet (the chronicle would then never start): the chat
      // follows it there once it has (`onConversationMoved`).
      void refresh().then(() => {
        if (id && completed) router.push(`/chronicle/${id}`);
      });
    },
    [refresh, router],
  );

  // For waiting on a turn that runs on without the page.
  const reloadMessages = useCallback(async () => {
    const res = await fetch("/api/setup/chat");
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<LoadedConversation>;
    return data.messages
      ? {
          messages: data.messages,
          turnRunning: data.turnRunning,
          movedTo: data.movedTo,
        }
      : null;
  }, []);

  // A turn the page waited for founded or opened a chronicle.
  const handleConversationMoved = useCallback(
    (entryId: string) => {
      void refresh().then(() => router.push(`/chronicle/${entryId}`));
    },
    [refresh, router],
  );

  return (
    <div className="flex h-dvh min-h-0 flex-col">
      {/* Small screens: menu + switch between chat and municipality */}
      <div className="flex shrink-0 items-center gap-2 border-b px-2 py-1.5 lg:hidden">
        <SidebarToggle />
        <div className="bg-muted ml-auto flex rounded-lg p-0.5" role="tablist">
          {(["chat", "municipality"] as const).map((view) => (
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
              {view === "chat" ? "Rozhovor" : "Obec"}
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
              api="/api/setup/chat"
              initialMessages={initialMessages}
              kickoff={initialMessages.length === 0}
              uploadsEnabled={municipality !== null}
              uploadMunicipalityId={municipality?.id ?? null}
              toolLabels={SETUP_TOOL_LABELS}
              clientTools={SETUP_CLIENT_TOOLS}
              approvals={APPROVALS}
              onData={handleData}
              onTurnFinished={handleTurnFinished}
              onClientToolCall={runClientTool}
              reloadMessages={reloadMessages}
              turnRunning={turnRunning}
              onConversationMoved={handleConversationMoved}
              footnote="Dalimil se může mýlit. Obec a rok si před založením kroniky zkontrolujte."
            />
          </div>
        </section>

        <section
          aria-label="Vaše obec"
          className={cn(
            "min-w-0 flex-1 border-l lg:max-w-[40rem] lg:min-w-[24rem]",
            mobileView === "municipality" ? "block" : "hidden",
            "lg:block",
          )}
        >
          <MunicipalityCard municipality={municipality} />
        </section>
      </div>
    </div>
  );
}
