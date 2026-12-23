import { vi } from "vitest";
import type { Container } from "@/container";
import type {
  ChronicleEntry,
  ExternalLink,
  KnowledgeItem,
  Upload,
} from "@/domain/entities";
import type { ChronicleUIMessage } from "@/lib/chronicle-chat";
import { planMessageSave } from "@/application/chat/plan-message-save";
import type { AccessState } from "@/application/billing/chronicle-access";
import {
  PAYMENTS_OFF,
  billingIn,
} from "@/application/billing/__tests__/fake-billing";
import type { McpContext, McpToolDef } from "../mcp-context";

type Row = { id: string; role: string; message: unknown; position: number };

export function entry(overrides: Partial<ChronicleEntry> = {}): ChronicleEntry {
  return {
    id: "e1",
    municipalityId: "m1",
    title: "Kronika Dolní Lhota – 2025",
    content: "# Úvod\n\nRok začal mrazem.\n\n# Počasí",
    year: 2025,
    period: null,
    status: "draft",
    generatingStatus: null,
    grandfathered: false,
    createdBy: "u1",
    approvedBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as ChronicleEntry;
}

export function knowledgeItem(
  overrides: Partial<KnowledgeItem> = {},
): KnowledgeItem {
  return {
    id: "k1",
    municipalityId: "m1",
    title: "Pouť",
    content: "Pouť na návsi.",
    type: "event",
    category: "kultura",
    sourceType: "crawl",
    sourceId: null,
    sourceUrl: null,
    contentHash: null,
    date: new Date("2025-07-12T00:00:00"),
    dateEnd: null,
    confidence: 0.8,
    verified: false,
    relevance: 0.8,
    tags: [],
    metadata: {},
    createdBy: "u1",
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

/** In-memory container for MCP tool tests. */
export function fakeContainer(
  init: {
    entries?: ChronicleEntry[];
    items?: KnowledgeItem[];
    uploads?: Partial<Upload>[];
    messages?: ChronicleUIMessage[];
    styleText?: string | null;
    /** Municipality ids of user u1; default ["m1"]. */
    memberOf?: string[];
    /**
     * Whether the municipality has a weather station; default true. It has
     * no water station. Without one (and without a location to find one)
     * the weather is unavailable; with one it fails, as the container has
     * no ČHMÚ service.
     */
    weatherStation?: boolean;
    /** With payments on, the state every chronicle is in; default payments off. */
    billing?: AccessState;
  } = {},
) {
  const entries = init.entries ?? [
    entry(),
    entry({ id: "e-other", municipalityId: "m2" }),
  ];
  const items = [...(init.items ?? [])];
  let rows: Row[] = (init.messages ?? []).map((m, position) => ({
    id: m.id,
    role: m.role,
    message: m,
    position,
  }));
  const links: ExternalLink[] = [];
  const municipality = {
    id: "m1",
    name: "Dolní Lhota",
    chronicleStyleText: init.styleText ?? null,
  };
  const municipalities = [
    municipality,
    { id: "m2", name: "Horní Lhota", chronicleStyleText: null },
  ];
  const memberOf = [...(init.memberOf ?? ["m1"])];

  const container = {
    ...(init.billing ? billingIn(init.billing) : PAYMENTS_OFF),
    chronicleEntryRepository: {
      findById: async (id: string) => entries.find((e) => e.id === id) ?? null,
      findByMunicipality: async (municipalityId: string) =>
        entries.filter((e) => e.municipalityId === municipalityId),
      create: async (data: Partial<ChronicleEntry>) => {
        const created = entry({ ...data, id: `e${entries.length + 1}` });
        entries.push(created);
        return created;
      },
      update: vi.fn(async (id: string, data: Partial<ChronicleEntry>) => {
        const e = entries.find((x) => x.id === id)!;
        Object.assign(e, data);
        return e;
      }),
    },
    municipalityRepository: {
      findById: async (id: string) =>
        municipalities.find((m) => m.id === id) ?? null,
      findByIds: async (ids: string[]) =>
        municipalities.filter((m) => ids.includes(m.id)),
      update: vi.fn(async (_id: string, data: Record<string, unknown>) => {
        Object.assign(municipality, data);
        return municipality;
      }),
    },
    municipalityMemberRepository: {
      isMember: async (userId: string, municipalityId: string) =>
        userId === "u1" && memberOf.includes(municipalityId),
      findMunicipalityIds: async (userId: string) =>
        userId === "u1" ? [...memberOf] : [],
    },
    knowledgeItemRepository: {
      findByMunicipality: async (municipalityId: string) =>
        items.filter((i) => i.municipalityId === municipalityId),
      create: vi.fn(async (data: Partial<KnowledgeItem>) => {
        const created = knowledgeItem({ ...data, id: `k${items.length + 1}` });
        items.push(created);
        return created;
      }),
      createMany: vi.fn(async (data: Partial<KnowledgeItem>[]) =>
        data.map((d) => {
          const created = knowledgeItem({ ...d, id: `k${items.length + 1}` });
          items.push(created);
          return created;
        }),
      ),
    },
    municipalitySourceRepository: {
      findByMunicipalityAndAdapter: async (
        _municipalityId: string,
        adapterId: string,
      ) =>
        adapterId === "chmu_weather" && (init.weatherStation ?? true)
          ? { id: "s1", config: { stationId: "ST1" } }
          : null,
    },
    uploadRepository: {
      findByMunicipality: async (municipalityId: string) =>
        (init.uploads ?? []).filter((u) => u.municipalityId === municipalityId),
      findById: async (id: string) =>
        (init.uploads ?? []).find((u) => u.id === id) ?? null,
    },
    chronicleMessageRepository: {
      findByEntry: async () =>
        [...rows]
          .sort((a, b) => a.position - b.position)
          .map((r) => ({ ...r, entryId: "e1", createdAt: new Date() })),
      saveMessages: async (
        _entryId: string,
        messages: Omit<Row, "position">[],
        options?: { removeIds?: string[] },
      ) => {
        const plan = planMessageSave(rows, messages, options?.removeIds ?? []);
        const byId = new Map(messages.map((m) => [m.id, m]));
        rows = rows
          .filter((r) => !plan.deletes.includes(r.id))
          .map((r) =>
            plan.updates.includes(r.id) ? { ...r, ...byId.get(r.id)! } : r,
          );
        for (const ins of plan.inserts) {
          rows.push({ ...byId.get(ins.id)!, position: ins.position });
        }
      },
    },
    externalLinkRepository: {
      upsertGeneric: async (tokenId: string, entryId: string) => {
        let link = links.find(
          (l) => l.tokenId === tokenId && l.entryId === entryId && !l.sessionId,
        );
        if (!link) {
          link = {
            id: `l${links.length + 1}`,
            tokenId,
            entryId,
            sessionId: null,
            cursorMessageId: null,
            lastActivityAt: new Date(),
            createdAt: new Date(),
          };
          links.push(link);
        }
        return link;
      },
      findGeneric: async (tokenId: string, entryId: string) =>
        links.find(
          (l) => l.tokenId === tokenId && l.entryId === entryId && !l.sessionId,
        ) ?? null,
      setCursor: async (id: string, messageId: string | null) => {
        const link = links.find((l) => l.id === id);
        if (link) link.cursorMessageId = messageId;
      },
      touchEntry: vi.fn(async () => {}),
      bindSession: async (
        tokenId: string,
        entryId: string,
        sessionId: string,
      ) => {
        let link = links.find(
          (l) => l.tokenId === tokenId && l.sessionId === sessionId,
        );
        if (link) {
          if (link.entryId !== entryId) link.cursorMessageId = null;
          link.entryId = entryId;
          link.lastActivityAt = new Date();
        } else {
          link = {
            id: `l${links.length + 1}`,
            tokenId,
            entryId,
            sessionId,
            cursorMessageId: null,
            lastActivityAt: new Date(),
            createdAt: new Date(),
          };
          links.push(link);
        }
        return link;
      },
      findBySession: async (tokenId: string, sessionId: string) =>
        links.find((l) => l.tokenId === tokenId && l.sessionId === sessionId) ??
        null,
      deleteSession: async (tokenId: string, sessionId: string) => {
        const index = links.findIndex(
          (l) => l.tokenId === tokenId && l.sessionId === sessionId,
        );
        if (index !== -1) links.splice(index, 1);
      },
    },
  } as unknown as Container;

  const messages = () =>
    [...rows]
      .sort((a, b) => a.position - b.position)
      .map((r) => r.message as ChronicleUIMessage);

  return {
    container,
    entries,
    items,
    links,
    municipality,
    memberOf,
    messages,
  };
}

export function context(
  container: Container,
  client: McpContext["client"] = "generic",
): McpContext {
  return {
    container,
    tokenId: "t1",
    userId: "u1",
    client,
  };
}

export async function call(
  tools: McpToolDef[],
  name: string,
  args: Record<string, unknown> = {},
) {
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool.handler(args) as Promise<Record<string, unknown>>;
}
