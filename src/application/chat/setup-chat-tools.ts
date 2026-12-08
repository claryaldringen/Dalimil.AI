/**
 * Tools of the setup chat: Dalimil finds the user's municipality (from the
 * browser location or a name), the user confirms it with a button, Dalimil
 * finds its website and creates the first chronicle.
 *
 * Data about the municipality always comes from ARES, never from the model:
 * the model only passes an IČO it got from a search result.
 */

import { tool, type ToolSet, type UIMessageStreamWriter } from "ai";
import { z } from "zod";
import type { Container } from "@/container";
import type { AresSearchResult } from "@/domain/services";
import type { SetupEvent, SetupUIMessage } from "@/lib/setup-chat";
import { isPrivateUrl } from "@/lib/url-safety";
import {
  plainMunicipalityName,
  sameMunicipalityName,
} from "@/lib/municipality-name";
import { addMunicipalityForUser } from "@/application/use-cases/add-municipality-for-user";
import { createChronicle } from "@/application/use-cases/create-chronicle";
import { startMunicipalityBackgroundWork } from "@/application/use-cases/start-municipality-background-work";
import { createReadUploadTool } from "./read-upload-tool";

export interface SetupChatState {
  municipalityId: string | null;
  createdEntryId: string | null;
}

export interface SetupChatToolContext {
  userId: string;
  /** Mutated by the tools within a turn. */
  state: SetupChatState;
  container: Container;
  writer: UIMessageStreamWriter<SetupUIMessage>;
  /** Runs work after the response (`after` from the route). */
  scheduleBackground: (task: () => Promise<void>) => void;
}

const NOT_CONFIRMED = {
  ok: false as const,
  error: "municipality not confirmed yet",
};

const MAX_LOCATION_CANDIDATES = 5;
const MAX_SEARCH_CANDIDATES = 8;

function emit(ctx: SetupChatToolContext, event: SetupEvent) {
  ctx.writer.write({ type: "data-setup", data: event, transient: true });
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function sameDistrict(a: string | null, b: string | null): boolean {
  return Boolean(a && b) && sameMunicipalityName(a!, b!);
}

/** Candidates in order: same district and exact name first. */
function rank(
  results: AresSearchResult[],
  names: string[],
  district: string | null,
  limit: number,
): AresSearchResult[] {
  const seen = new Set<string>();
  const unique = results.filter((r) => !seen.has(r.ico) && seen.add(r.ico));
  const score = (r: AresSearchResult) =>
    (sameDistrict(r.district, district) ? 2 : 0) +
    (names.some((n) => sameMunicipalityName(n, r.name)) ? 1 : 0);
  return unique
    .map((r, i) => ({ r, i, s: score(r) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map(({ r }) => r);
}

export function buildSetupChatTools(ctx: SetupChatToolContext): ToolSet {
  const { container: c, state } = ctx;

  return {
    requestLocation: tool({
      description:
        "Asks the browser for the user's location. The browser shows its own permission prompt. Returns { lat, lon, accuracy } or { error } when the user declines or it is not available.",
      inputSchema: z.object({}),
    }),

    findMunicipalityByLocation: tool({
      description:
        "Finds the municipality at a location (from requestLocation) and returns matching municipalities from the official register (ARES), best match first.",
      inputSchema: z.object({
        lat: z.number().min(-90).max(90),
        lon: z.number().min(-180).max(180),
      }),
      execute: async ({ lat, lon }) => {
        try {
          const place = await c.reverseGeocodingService.findPlace(lat, lon);
          if (!place) {
            return {
              ok: false as const,
              error: "No municipality found at this location.",
            };
          }
          const names = [place.municipalityName, ...place.alternativeNames];
          const results: AresSearchResult[] = [];
          for (const name of names) {
            results.push(...(await c.aresService.searchMunicipalities(name)));
          }
          return {
            ok: true as const,
            place: {
              municipalityName: place.municipalityName,
              partName: place.partName,
              district: place.district,
              region: place.region,
            },
            candidates: rank(
              results,
              names,
              place.district,
              MAX_LOCATION_CANDIDATES,
            ),
          };
        } catch (e) {
          return { ok: false as const, error: errorMessage(e) };
        }
      },
    }),

    searchMunicipality: tool({
      description:
        "Searches the official register (ARES) for municipalities by name. Pass the district (okres) when the user mentioned it.",
      inputSchema: z.object({
        name: z.string().min(2).max(100),
        district: z.string().max(100).optional(),
      }),
      execute: async ({ name, district }) => {
        try {
          const results = await c.aresService.searchMunicipalities(
            plainMunicipalityName(name),
          );
          return {
            ok: true as const,
            candidates: rank(
              results,
              [name],
              district ?? null,
              MAX_SEARCH_CANDIDATES,
            ),
          };
        } catch (e) {
          return { ok: false as const, error: errorMessage(e) };
        }
      },
    }),

    confirmMunicipality: tool({
      description:
        "Shows the user a card with the municipality and buttons to confirm it. Use with an IČO from a search result; name and district are shown on the card. Runs only after the user confirms.",
      inputSchema: z.object({
        ico: z.string().regex(/^\d{8}$/),
        name: z.string().min(1).max(200),
        district: z.string().max(100).nullable(),
      }),
      needsApproval: true,
      execute: async ({ ico, name }) => {
        try {
          const record = await c.aresService.findMunicipalityByIco(ico);
          if (!record) {
            return {
              ok: false as const,
              error: "This IČO does not belong to a municipality.",
            };
          }
          if (!sameMunicipalityName(record.name, name)) {
            return {
              ok: false as const,
              error: `This IČO belongs to ${record.name}, not ${name}.`,
            };
          }
          const { municipalityId } = await addMunicipalityForUser(
            c,
            ctx.userId,
            {
              ico: record.ico,
              name: record.name,
              region: record.region,
              district: record.district,
              address: record.address,
            },
          );
          // A different municipality confirmed in the same conversation
          // replaces the earlier one.
          if (state.municipalityId && state.municipalityId !== municipalityId) {
            await c.municipalityMemberRepository.remove(
              ctx.userId,
              state.municipalityId,
            );
          }
          state.municipalityId = municipalityId;
          emit(ctx, {
            kind: "municipality-confirmed",
            municipality: {
              name: record.name,
              district: record.district,
              region: record.region,
              ico: record.ico,
            },
          });
          return {
            ok: true as const,
            municipality: {
              name: record.name,
              district: record.district,
              region: record.region,
            },
          };
        } catch (e) {
          return { ok: false as const, error: errorMessage(e) };
        }
      },
    }),

    findWebsite: tool({
      description:
        "Looks for the confirmed municipality's website. Returns the address or null.",
      inputSchema: z.object({}),
      execute: async () => {
        if (!state.municipalityId) return NOT_CONFIRMED;
        try {
          const municipality = await c.municipalityRepository.findById(
            state.municipalityId,
          );
          if (!municipality) return NOT_CONFIRMED;
          const plain = plainMunicipalityName(municipality.name);
          const websiteUrl =
            (await c.websiteDiscoveryService.discoverWebsite(plain)) ??
            (plain !== municipality.name
              ? await c.websiteDiscoveryService.discoverWebsite(
                  municipality.name,
                )
              : null);
          return { ok: true as const, websiteUrl };
        } catch (e) {
          return { ok: false as const, error: errorMessage(e) };
        }
      },
    }),

    setWebsite: tool({
      description:
        "Saves the municipality's website after the user confirmed or corrected it.",
      inputSchema: z.object({ url: z.string().min(1).max(500) }),
      execute: async ({ url }) => {
        if (!state.municipalityId) return NOT_CONFIRMED;
        let parsed: URL;
        try {
          parsed = new URL(url.trim());
        } catch {
          return { ok: false as const, error: "Not a valid web address." };
        }
        if (
          (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
          isPrivateUrl(parsed.href)
        ) {
          return {
            ok: false as const,
            error: "Only public http or https addresses can be saved.",
          };
        }
        try {
          const websiteUrl = url.trim();
          await c.municipalityRepository.update(state.municipalityId, {
            websiteUrl,
          });
          emit(ctx, { kind: "website-set", websiteUrl });
          return { ok: true as const, websiteUrl };
        } catch (e) {
          return { ok: false as const, error: errorMessage(e) };
        }
      },
    }),

    createFirstChronicle: tool({
      description:
        "Creates the first chronicle for the chosen year and starts collecting public sources in the background. Ends the setup.",
      inputSchema: z.object({ year: z.number().int() }),
      execute: async ({ year }) => {
        if (!state.municipalityId) return NOT_CONFIRMED;
        const currentYear = new Date().getFullYear();
        if (year < 1900 || year > currentYear) {
          return {
            ok: false as const,
            error: `The year must be between 1900 and ${currentYear}.`,
          };
        }
        if (state.createdEntryId) {
          return { ok: true as const, entryId: state.createdEntryId, year };
        }
        try {
          const entry = await createChronicle(c, {
            municipalityId: state.municipalityId,
            userId: ctx.userId,
            year,
          });
          state.createdEntryId = entry.id;
          emit(ctx, { kind: "chronicle-created", entryId: entry.id });
          // The chronicle exists: a failure to start the background work
          // must not keep the user from moving into it.
          try {
            await startMunicipalityBackgroundWork(
              c,
              state.municipalityId,
              ctx.userId,
              ctx.scheduleBackground,
            );
          } catch (e) {
            console.error("[setup] could not start background work", e);
          }
          return { ok: true as const, entryId: entry.id, year };
        } catch (e) {
          return { ok: false as const, error: errorMessage(e) };
        }
      },
    }),

    readUpload: createReadUploadTool(c, (id) => id === state.municipalityId),
  };
}
