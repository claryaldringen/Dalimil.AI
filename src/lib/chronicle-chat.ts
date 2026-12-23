/**
 * Types shared by the chronicle chat endpoint and the workspace UI.
 *
 * Besides the normal chat messages, the server streams transient
 * `data-chronicle` parts that drive the live chronicle column on the right.
 */
import type { UIMessage } from "ai";
import type { ChatDataParts, StoppedTurnMetadata } from "./chat-parts";
import { formatKc } from "./money";

export type ChronicleEvent =
  /** The AI started (re)generating the chronicle or some of its sections. */
  | { kind: "generation-started"; sectionIds: string[] | null }
  /** The chapter being written now (again on a retry); of `totalSteps`. */
  | { kind: "generation-step"; chapter: string; totalSteps?: number }
  /** Streamed chunk of the text being written. */
  | { kind: "generation-text"; text: string }
  /** Generation ended (successfully or not). */
  | { kind: "generation-finished"; ok: boolean; error?: string }
  /** Chronicle text changed on the server; the document should reload. */
  | { kind: "content-updated"; content: string }
  /** Chronicle text corrected by the review while writing goes on; the live chapter stays. */
  | { kind: "content-revised"; content: string };

/** Why writing waits for a payment: the chronicle is not paid, or its paid part is used up. */
export type PaymentReason = "unpaid" | "exhausted";

/**
 * What `writeChronicle` and `writeSection` return instead of writing; the
 * chronicle chat's 402 carries the same reason and price.
 */
export interface PaymentRequired {
  paymentRequired: true;
  reason: PaymentReason;
  /** What the payment that is due costs, in haléře. */
  priceHaler: number;
}

/** `code` of the 402 the chronicle chat answers when the chronicle has to be paid first. */
export const PAYMENT_REQUIRED_CODE = "payment-required";

/** Whether `value` (a tool's result, a 402's body) says writing waits for a payment. */
export function isPaymentRequired(value: unknown): value is PaymentRequired {
  const v = value as Partial<PaymentRequired> | null | undefined;
  return (
    v?.paymentRequired === true &&
    (v.reason === "unpaid" || v.reason === "exhausted") &&
    typeof v.priceHaler === "number"
  );
}

/**
 * The payment the turn ended on: Dalimil's last message, when its last tool
 * result (a question card aside) is a writing tool that waits for a payment.
 */
export function lastPaymentRequired(
  messages: UIMessage[],
): (PaymentRequired & { toolCallId: string }) | null {
  const last = messages.at(-1);
  if (last?.role !== "assistant") return null;
  const result = last.parts.findLast(
    (p) =>
      p.type.startsWith("tool-") &&
      p.type !== "tool-offerChoices" &&
      (p as { state?: string }).state === "output-available",
  ) as { toolCallId: string; output?: unknown } | undefined;
  if (!result || !isPaymentRequired(result.output)) return null;
  const { reason, priceHaler } = result.output;
  return {
    paymentRequired: true,
    reason,
    priceHaler,
    toolCallId: result.toolCallId,
  };
}

/** The sentence the chat shows when writing waits for a payment. */
export function paymentRequiredText({
  reason,
  priceHaler,
}: Pick<PaymentRequired, "reason" | "priceHaler">): string {
  return reason === "exhausted"
    ? `Úpravy kroniky vyčerpaly, co zaplacená cena pokrývá. Další úpravy stojí ${formatKc(priceHaler)}.`
    : `Kronika je připravená k napsání. Napsání kroniky stojí ${formatKc(priceHaler)}.`;
}

/** Tool outside the app that wrote a message (absent: written in the app). */
export type ExternalSource = "claude-code" | "mcp";

/** How messages from tools outside the app are labelled. */
export const EXTERNAL_SOURCE_LABELS: Record<
  ExternalSource,
  { name: string; from: string }
> = {
  "claude-code": { name: "Claude Code", from: "z Claude Code" },
  mcp: { name: "AI nástroj", from: "z jiného AI nástroje" },
};

export interface ChronicleMessageMetadata extends StoppedTurnMetadata {
  source?: ExternalSource;
}

/**
 * `data-actions` sits in a message pushed from Claude Code (or another MCP
 * client) and lists what the tool changed, e.g. "Zapsáno: Úvod".
 */
export type ChronicleUIMessage = UIMessage<
  ChronicleMessageMetadata,
  { chronicle: ChronicleEvent; actions: { notes: string[] } } & ChatDataParts
>;

/**
 * Czech labels for chat tool calls shown in the conversation;
 * `paymentRequired` when the tool waited for a payment instead of running.
 */
export const CHAT_TOOL_LABELS: Record<
  string,
  { running: string; done: string; paymentRequired?: string }
> = {
  readWebsite: { running: "Čtu web obce…", done: "Web obce přečten" },
  readWebsiteDocuments: {
    running: "Čtu dokumenty z webu obce…",
    done: "Dokumenty z webu obce přečteny",
  },
  getSources: {
    running: "Zjišťuji, co o roce víme…",
    done: "Přehled toho, co o roce víme",
  },
  // No longer a tool; kept so that past conversations still read well.
  fetchPublicData: {
    running: "Stahuji veřejná data…",
    done: "Veřejná data stažena",
  },
  saveFacts: { running: "Ukládám informace…", done: "Informace uloženy" },
  removeFacts: {
    running: "Odstraňuji chybné údaje…",
    done: "Chybné údaje odstraněny",
  },
  webSearch: {
    running: "Hledám na internetu…",
    done: "Hledáno na internetu",
  },
  webFetch: { running: "Čtu stránku…", done: "Přečtena stránka" },
  extractFromUrl: {
    running: "Čtu odkaz…",
    done: "Odkaz přečten",
  },
  readUpload: { running: "Čtu soubor…", done: "Soubor přečten" },
  searchMaterials: {
    running: "Hledám, co o roce víme…",
    done: "Prohledáno, co o roce víme",
  },
  readChronicle: { running: "Čtu kroniku…", done: "Kronika přečtena" },
  researchYear: {
    running: "Hledám, co se o obci psalo…",
    done: "Prohledán tisk a internet",
  },
  useOlderChronicle: {
    running: "Čtu starší kroniku…",
    done: "Vzor kroniky uložen",
  },
  useChronicleContent: {
    running: "Čtu obsah starší kroniky…",
    done: "Podklady ze starší kroniky upraveny",
  },
  saveTemplate: {
    running: "Ukládám vzor kroniky…",
    done: "Vzor kroniky uložen",
  },
  planChronicle: {
    running: "Promýšlím kapitoly na tento rok…",
    done: "Návrh kapitol hotový",
  },
  setChapters: { running: "Upravuji kapitoly…", done: "Kapitoly upraveny" },
  writeChronicle: {
    running: "Píšu kroniku…",
    done: "Kronika napsána",
    paymentRequired: "Psaní kroniky čeká na zaplacení",
  },
  writeSection: {
    running: "Upravuji kroniku…",
    done: "Kronika upravena",
    paymentRequired: "Úprava kroniky čeká na zaplacení",
  },
};
