"use client";

import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import type { UIMessage } from "ai";
import { cn } from "@/lib/utils";
import {
  CHAT_TOOL_LABELS,
  lastPaymentRequired,
  type ChronicleEvent,
  type ChronicleUIMessage,
  type PaymentRequired,
} from "@/lib/chronicle-chat";
import {
  awaitsWebsiteRead,
  chronicleStartsHere,
  type ChatTrigger,
} from "@/lib/chat-parts";
import { SETUP_TOOL_LABELS } from "@/lib/setup-chat";
import type { PurchaseView } from "@/application/billing/purchase-chronicle";
import {
  pastPaymentRequest,
  paymentRequest,
  type PaymentRequest,
} from "@/hooks/use-chronicle-purchase";
import { ChatPanel } from "./chat-panel";
import { PaymentCard } from "./payment-card";
import { ChronicleDocument, type WorkspaceEntry } from "./chronicle-document";
import { nextGeneration, type GenerationState } from "./generation-state";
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
      setGeneration((g) => nextGeneration(g, event));
      switch (event.kind) {
        case "generation-started":
          setMobileView("chronicle");
          void refresh();
          break;
        case "generation-finished":
          if (!event.ok) {
            toast.error("Kroniku se nepodařilo dopsat", {
              description: event.error,
            });
          }
          void refresh();
          break;
        case "content-updated":
        case "content-revised":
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

  // A turn the chat waited for has ended: its text changes never reached
  // this page, so the chronicle column loads the text again.
  const [textChangedElsewhere, setTextChangedElsewhere] = useState(0);
  const handleTurnSettled = useCallback(() => {
    setGeneration(null);
    setTextChangedElsewhere((n) => n + 1);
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

  // Paying: the conversation may end on writing that waited for a payment
  // (whether it is still due, the server says); the chat asks again when a
  // turn ends so or a message is refused. Once paid, Dalimil goes on with a
  // hidden trigger – once per purchase.
  const [paymentAsked, setPaymentAsked] = useState<PaymentRequest | null>(
    () => {
      const past = lastPaymentRequired(initialMessages);
      return past ? pastPaymentRequest(past) : null;
    },
  );
  const [paidTrigger, setPaidTrigger] = useState<{
    id: string;
    trigger: ChatTrigger;
  } | null>(null);
  const handlePaymentRequired = useCallback((payment: PaymentRequired) => {
    setPaymentAsked(paymentRequest(payment));
  }, []);
  const handlePaid = useCallback((purchase: PurchaseView) => {
    setPaidTrigger({
      id: purchase.variableSymbol,
      trigger: { kind: "payment-received" },
    });
  }, []);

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
              uploadYear={entry.year}
              uploadChronicleId={entry.id}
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
              onTurnSettled={handleTurnSettled}
              onPaymentRequired={handlePaymentRequired}
              afterMessages={
                <PaymentCard
                  chronicleId={entry.id}
                  request={paymentAsked}
                  onContinue={handlePaid}
                />
              }
              sendTrigger={paidTrigger}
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
            textChangedElsewhere={textChangedElsewhere}
          />
        </section>
      </div>
    </div>
  );
}
