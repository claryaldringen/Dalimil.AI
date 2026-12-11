/**
 * Tools of the new-chronicle conversation: Dalimil settles the municipality
 * (one of the user's, picked on a choice card, or a new one found from the
 * browser location or a name and confirmed with a button), its website for a
 * new one, and the year; then creates the chronicle or opens an existing one.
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
import {
  startMunicipalityBackgroundWork,
  startWebsiteCrawl,
} from "@/application/use-cases/start-municipality-background-work";
import { requireChronicleAccess } from "@/application/access/require-member";
import { offerChoicesInputSchema } from "@/lib/chat-parts";
import { createReadUploadTool } from "./read-upload-tool";
import { createActivityReporter, shortUrl } from "./activity-reporter";
import { czechPlural } from "@/lib/activity";

const ARES = {
  label: "Registr ekonomických subjektů (ARES)",
  href: "https://ares.gov.cz/",
};
const MAP = {
  label: "Mapa (OpenStreetMap)",
  href: "https://www.openstreetmap.org/",
};
const municipalities = (n: number) => czechPlural(n, "obec", "obce", "obcí");

export interface SetupChatState {
  /** The municipality settled in the draft. */
  municipalityId: string | null;
  createdEntryId: string | null;
  /** An existing chronicle the user chose to open instead. */
  openedEntryId: string | null;
}

export interface SetupChatToolContext {
  userId: string;
  /** Mutated by the tools within a turn. */
  state: SetupChatState;
  container: Container;
  writer: UIMessageStreamWriter<SetupUIMessage>;
  /** Runs background work that outlives the response (the route keeps it alive). */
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
      execute: async ({ lat, lon }, { toolCallId }) => {
        const activity = createActivityReporter(ctx.writer, toolCallId);
        try {
          activity.report({ ...MAP, state: "running" });
          const place = await c.reverseGeocodingService.findPlace(lat, lon);
          if (!place) {
            activity.report({
              ...MAP,
              state: "failed",
              note: "obec nenalezena",
            });
            return {
              ok: false as const,
              error: "No municipality found at this location.",
              activity: activity.items(),
            };
          }
          activity.report({
            ...MAP,
            state: "done",
            note: place.municipalityName,
          });
          activity.report({ ...ARES, state: "running" });
          const names = [place.municipalityName, ...place.alternativeNames];
          const results: AresSearchResult[] = [];
          for (const name of names) {
            results.push(...(await c.aresService.searchMunicipalities(name)));
          }
          const candidates = rank(
            results,
            names,
            place.district,
            MAX_LOCATION_CANDIDATES,
          );
          activity.report({
            ...ARES,
            state: "done",
            note: municipalities(candidates.length),
          });
          return {
            ok: true as const,
            place: {
              municipalityName: place.municipalityName,
              partName: place.partName,
              district: place.district,
              region: place.region,
            },
            candidates,
            activity: activity.items(),
          };
        } catch (e) {
          return {
            ok: false as const,
            error: errorMessage(e),
            activity: activity.items(),
          };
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
      execute: async ({ name, district }, { toolCallId }) => {
        const activity = createActivityReporter(ctx.writer, toolCallId);
        activity.report({ ...ARES, state: "running" });
        try {
          const results = await c.aresService.searchMunicipalities(
            plainMunicipalityName(name),
          );
          const candidates = rank(
            results,
            [name],
            district ?? null,
            MAX_SEARCH_CANDIDATES,
          );
          activity.report({
            ...ARES,
            state: "done",
            note: municipalities(candidates.length),
          });
          return {
            ok: true as const,
            candidates,
            activity: activity.items(),
          };
        } catch (e) {
          activity.report({
            ...ARES,
            state: "failed",
            note: "Registr neodpovídá.",
          });
          return {
            ok: false as const,
            error: errorMessage(e),
            activity: activity.items(),
          };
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
          const { municipalityId, created } = await addMunicipalityForUser(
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
          state.municipalityId = municipalityId;
          await c.chronicleDraftRepository.setMunicipality(
            ctx.userId,
            municipalityId,
          );
          if (created) {
            // A new municipality: learn about it in the background. Its
            // failure must not stop the conversation.
            try {
              await startMunicipalityBackgroundWork(
                c,
                municipalityId,
                ctx.userId,
                ctx.scheduleBackground,
              );
            } catch (e) {
              console.error("[setup] could not start background work", e);
            }
          }
          emit(ctx, {
            kind: "municipality-confirmed",
            municipality: {
              id: municipalityId,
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
            newMunicipality: created,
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
      execute: async (_input, { toolCallId }) => {
        if (!state.municipalityId) return NOT_CONFIRMED;
        const activity = createActivityReporter(ctx.writer, toolCallId);
        const onCheck = (url: string, found: boolean) =>
          activity.report({
            label: shortUrl(url),
            href: url,
            state: "done",
            note: found ? "nalezeno" : "nenalezeno",
          });
        try {
          const municipality = await c.municipalityRepository.findById(
            state.municipalityId,
          );
          if (!municipality) return NOT_CONFIRMED;
          const plain = plainMunicipalityName(municipality.name);
          const websiteUrl =
            (await c.websiteDiscoveryService.discoverWebsite(plain, onCheck)) ??
            (plain !== municipality.name
              ? await c.websiteDiscoveryService.discoverWebsite(
                  municipality.name,
                  onCheck,
                )
              : null);
          return {
            ok: true as const,
            websiteUrl,
            activity: activity.items(),
          };
        } catch (e) {
          return {
            ok: false as const,
            error: errorMessage(e),
            activity: activity.items(),
          };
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
          await startWebsiteCrawl(
            c,
            state.municipalityId,
            ctx.userId,
            ctx.scheduleBackground,
          );
          return { ok: true as const, websiteUrl };
        } catch (e) {
          return { ok: false as const, error: errorMessage(e) };
        }
      },
    }),

    createChronicle: tool({
      description:
        "Creates the chronicle of the settled municipality for a year and ends this conversation: it continues in the chronicle. When that year already has a chronicle, creates nothing and returns it as existing.",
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
          const existing = (
            await c.chronicleEntryRepository.findByMunicipality(
              state.municipalityId,
            )
          ).find((e) => e.year === year && !e.period);
          if (existing) {
            return {
              ok: false as const,
              existing: { entryId: existing.id, year },
            };
          }
          const entry = await createChronicle(c, {
            municipalityId: state.municipalityId,
            userId: ctx.userId,
            year,
          });
          state.createdEntryId = entry.id;
          emit(ctx, { kind: "chronicle-created", entryId: entry.id });
          return { ok: true as const, entryId: entry.id, year };
        } catch (e) {
          return { ok: false as const, error: errorMessage(e) };
        }
      },
    }),

    openChronicle: tool({
      description:
        "Opens an existing chronicle (entryId from createChronicle's existing result) instead of creating one. The user moves there after this turn.",
      inputSchema: z.object({ entryId: z.string().min(1).max(100) }),
      execute: async ({ entryId }) => {
        try {
          const entry = await requireChronicleAccess(c, ctx.userId, entryId);
          state.openedEntryId = entry.id;
          emit(ctx, { kind: "open-chronicle", entryId: entry.id });
          return { ok: true as const, entryId: entry.id, year: entry.year };
        } catch {
          return {
            ok: false as const,
            error: "This chronicle is not available.",
          };
        }
      },
    }),

    useMunicipality: tool({
      description:
        "Settles one of the user's own municipalities (its id from the list in the instructions) after the user picked it.",
      inputSchema: z.object({ municipalityId: z.string().min(1).max(100) }),
      execute: async ({ municipalityId }) => {
        const member = await c.municipalityMemberRepository.isMember(
          ctx.userId,
          municipalityId,
        );
        const municipality = member
          ? await c.municipalityRepository.findById(municipalityId)
          : null;
        if (!municipality) {
          return {
            ok: false as const,
            error: "The user is not a member of this municipality.",
          };
        }
        state.municipalityId = municipality.id;
        await c.chronicleDraftRepository.setMunicipality(
          ctx.userId,
          municipality.id,
        );
        emit(ctx, {
          kind: "municipality-confirmed",
          municipality: {
            id: municipality.id,
            name: municipality.name,
            district: municipality.district,
            region: municipality.region ?? null,
            ico: municipality.ico ?? "",
          },
          websiteUrl: municipality.websiteUrl ?? null,
        });
        const existingYears = (
          await c.chronicleEntryRepository.findByMunicipality(municipality.id)
        )
          .filter((e) => !e.period)
          .map((e) => e.year)
          .sort((a, b) => b - a);
        return {
          ok: true as const,
          municipality: {
            name: municipality.name,
            district: municipality.district,
          },
          websiteUrl: municipality.websiteUrl ?? null,
          existingYears,
        };
      },
    }),

    offerChoices: tool({
      description:
        "Shows a question with up to six buttons; the user's click comes back as { chosen: <option id> }. Use it for a few fixed answers (which municipality, open the existing chronicle or another year).",
      inputSchema: offerChoicesInputSchema,
    }),

    readUpload: createReadUploadTool(c, (id) => id === state.municipalityId),
  };
}
