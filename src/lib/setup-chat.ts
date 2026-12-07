/**
 * Types shared by the setup chat endpoint and the workspace UI.
 *
 * The setup chat is the conversation in which a new user sets up their
 * municipality with Dalimil. Besides the normal chat messages, the server
 * streams transient `data-setup` parts that update the municipality card.
 */
import type { UIMessage } from "ai";
import type { ChatDataParts } from "./chat-parts";

export type SetupEvent =
  | {
      kind: "municipality-confirmed";
      municipality: {
        name: string;
        district: string | null;
        region: string | null;
        ico: string;
      };
    }
  | { kind: "website-set"; websiteUrl: string }
  | { kind: "chronicle-created"; entryId: string };

export type SetupUIMessage = UIMessage<
  never,
  { setup: SetupEvent } & ChatDataParts
>;

/** Setup tools that run in the browser, not on the server. */
export const SETUP_CLIENT_TOOLS = ["requestLocation"] as const;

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
  createFirstChronicle: {
    running: "Zakládám kroniku…",
    done: "Kronika založena",
  },
  readUpload: { running: "Čtu soubor…", done: "Soubor přečten" },
};
