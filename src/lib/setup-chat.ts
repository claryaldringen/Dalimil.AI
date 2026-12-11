/**
 * Types shared by the setup chat endpoint and the workspace UI.
 *
 * The setup chat is the new-chronicle conversation: Dalimil settles the
 * municipality and the year with the user. Besides the normal chat messages, the server
 * streams transient `data-setup` parts that update the municipality card.
 */
import type { UIMessage } from "ai";
import {
  OFFER_CHOICES_TOOL,
  type ChatDataParts,
  type StoppedTurnMetadata,
} from "./chat-parts";

export type SetupEvent =
  | {
      kind: "municipality-confirmed";
      municipality: {
        id: string;
        name: string;
        district: string | null;
        region: string | null;
        ico: string;
      };
      /** Known for a municipality the user already had. */
      websiteUrl?: string | null;
    }
  | { kind: "website-set"; websiteUrl: string }
  | { kind: "chronicle-created"; entryId: string }
  | { kind: "open-chronicle"; entryId: string };

export type SetupUIMessage = UIMessage<
  StoppedTurnMetadata,
  { setup: SetupEvent } & ChatDataParts
>;

/** Tools of this chat that the browser answers, not the server. */
export const SETUP_CLIENT_TOOLS = [
  "requestLocation",
  OFFER_CHOICES_TOOL,
] as const;

/** Output of the browser's `requestLocation` tool. */
export type LocationOutput =
  | { lat: number; lon: number; accuracy: number }
  | { error: "denied" | "unavailable" | "timeout" };

/** Czech labels for setup tool calls shown in the conversation. */
export const SETUP_TOOL_LABELS: Record<
  string,
  { running: string; done: string; failed?: string }
> = {
  requestLocation: {
    running: "Zjišťuji polohu…",
    done: "Poloha zjištěna",
    failed: "Polohu se nepodařilo zjistit",
  },
  findMunicipalityByLocation: {
    running: "Hledám obec podle polohy…",
    done: "Obec podle polohy dohledána",
    failed: "Obec podle polohy nenalezena",
  },
  searchMunicipality: { running: "Hledám obec…", done: "Obec vyhledána" },
  confirmMunicipality: {
    running: "Ukládám obec…",
    done: "Obec potvrzena",
    failed: "Obec se nepodařilo uložit",
  },
  findWebsite: { running: "Hledám web obce…", done: "Web obce dohledán" },
  setWebsite: { running: "Ukládám web obce…", done: "Web obce uložen" },
  useMunicipality: { running: "Vybírám obec…", done: "Obec vybrána" },
  createChronicle: {
    running: "Zakládám kroniku…",
    done: "Kronika založena",
  },
  openChronicle: { running: "Otevírám kroniku…", done: "Kronika otevřena" },
  readUpload: { running: "Čtu soubor…", done: "Soubor přečten" },
};
