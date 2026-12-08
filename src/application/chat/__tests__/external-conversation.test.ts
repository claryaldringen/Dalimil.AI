import { describe, it, expect, beforeEach } from "vitest";
import type { Container } from "@/container";
import type { ChronicleUIMessage } from "@/lib/chronicle-chat";
import { planMessageSave } from "../plan-message-save";
import {
  LINK_TTL_MS,
  appendActionNote,
  appendExternalReply,
  appendExternalUserText,
  conversationAsText,
  isLinkLive,
  unseenAppMessages,
} from "../external-conversation";

type Row = { id: string; role: string; message: unknown; position: number };

function fakeContainer() {
  let rows: Row[] = [];
  const container = {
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
  } as unknown as Container;
  const messages = () =>
    [...rows]
      .sort((a, b) => a.position - b.position)
      .map((r) => r.message as ChronicleUIMessage);
  const appMessage = async (message: ChronicleUIMessage) => {
    await container.chronicleMessageRepository.saveMessages("e1", [
      { id: message.id, role: message.role, message },
    ]);
  };
  return { container, messages, appMessage };
}

const text = (m: ChronicleUIMessage) =>
  m.parts
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join("");

describe("external conversation", () => {
  let f: ReturnType<typeof fakeContainer>;
  beforeEach(() => {
    f = fakeContainer();
  });

  it("stores the user's text with its source", async () => {
    const id = await appendExternalUserText(f.container, {
      entryId: "e1",
      text: "Napiš úvod.",
      source: "claude-code",
    });
    const [m] = f.messages();
    expect(m.id).toBe(id);
    expect(m.role).toBe("user");
    expect(m.metadata).toEqual({ source: "claude-code" });
    expect(text(m)).toBe("Napiš úvod.");
  });

  it("merges notes in a row into one message", async () => {
    await appendExternalUserText(f.container, {
      entryId: "e1",
      text: "Stáhni data.",
      source: "claude-code",
    });
    for (const note of ["Staženo: počasí", "Zapsáno: Úvod"]) {
      await appendActionNote(f.container, {
        entryId: "e1",
        note,
        source: "claude-code",
      });
    }
    const all = f.messages();
    expect(all).toHaveLength(2);
    expect(all[1].role).toBe("assistant");
    expect(all[1].metadata).toEqual({ source: "claude-code" });
    expect(all[1].parts).toEqual([
      {
        type: "data-actions",
        data: { notes: ["Staženo: počasí", "Zapsáno: Úvod"] },
      },
    ]);
  });

  it("joins a reply to the notes of its turn", async () => {
    await appendActionNote(f.container, {
      entryId: "e1",
      note: "Zapsáno: Úvod",
      source: "claude-code",
    });
    const id = await appendExternalReply(f.container, {
      entryId: "e1",
      text: "Úvod je zapsaný.",
      source: "claude-code",
    });
    const all = f.messages();
    expect(all).toHaveLength(1);
    expect(all[0].id).toBe(id);
    expect(all[0].parts.map((p) => p.type)).toEqual(["data-actions", "text"]);
  });

  it("stores a reply without notes as a new message", async () => {
    await appendExternalUserText(f.container, {
      entryId: "e1",
      text: "Ahoj",
      source: "claude-code",
    });
    await appendExternalReply(f.container, {
      entryId: "e1",
      text: "Dobrý den.",
      source: "claude-code",
    });
    await appendActionNote(f.container, {
      entryId: "e1",
      note: "Zapsáno: Úvod",
      source: "claude-code",
    });
    const all = f.messages();
    expect(all.map((m) => m.role)).toEqual(["user", "assistant", "assistant"]);
    expect(text(all[1])).toBe("Dobrý den.");
  });

  it("does not merge notes into a message of another source", async () => {
    await appendActionNote(f.container, {
      entryId: "e1",
      note: "Zapsáno: Úvod",
      source: "mcp",
    });
    await appendActionNote(f.container, {
      entryId: "e1",
      note: "Zapsáno: Počasí",
      source: "claude-code",
    });
    expect(f.messages()).toHaveLength(2);
  });

  it("returns only app messages after the cursor", async () => {
    await f.appMessage({
      id: "a1",
      role: "user",
      parts: [{ type: "text", text: "Starší zpráva v aplikaci" }],
    });
    const cursor = await appendExternalUserText(f.container, {
      entryId: "e1",
      text: "Z Claude Code",
      source: "claude-code",
    });
    expect(
      await unseenAppMessages(f.container, {
        entryId: "e1",
        afterMessageId: cursor,
      }),
    ).toEqual({ text: null, lastMessageId: cursor });

    await f.appMessage({
      id: "a2",
      role: "user",
      parts: [{ type: "text", text: "Přidej do úvodu pouť." }],
    });
    await f.appMessage({
      id: "a3",
      role: "assistant",
      parts: [{ type: "text", text: "Pouť jsem doplnil." }],
    });
    await appendExternalReply(f.container, {
      entryId: "e1",
      text: "Odpověď z Claude Code",
      source: "claude-code",
    });
    const unseen = await unseenAppMessages(f.container, {
      entryId: "e1",
      afterMessageId: cursor,
    });
    expect(unseen.text).toBe(
      "Uživatel: Přidej do úvodu pouť.\n\nDalimil: Pouť jsem doplnil.",
    );
    expect(unseen.lastMessageId).toBe(f.messages().at(-1)!.id);
  });
});

describe("conversationAsText", () => {
  const messages: ChronicleUIMessage[] = [
    {
      id: "h",
      role: "user",
      parts: [{ type: "data-trigger", data: { kind: "kickoff" } }],
    },
    {
      id: "1",
      role: "user",
      parts: [
        { type: "text", text: "Tady je zápis." },
        {
          type: "data-attachments",
          data: {
            files: [
              {
                uploadId: "u1",
                fileName: "zapis.pdf",
                mimeType: "application/pdf",
                fileSize: 1,
              },
            ],
          },
        },
      ],
    },
    {
      id: "2",
      role: "assistant",
      parts: [
        {
          type: "tool-readUpload",
          toolCallId: "c1",
          state: "output-available",
          input: {},
          output: {},
        },
        { type: "text", text: "Přečetl jsem ho." },
      ],
    } as ChronicleUIMessage,
    {
      id: "3",
      role: "user",
      metadata: { source: "claude-code" },
      parts: [{ type: "text", text: "Napiš úvod." }],
    },
    {
      id: "4",
      role: "assistant",
      metadata: { source: "claude-code" },
      parts: [
        { type: "data-actions", data: { notes: ["Zapsáno: Úvod"] } },
        { type: "text", text: "Hotovo." },
      ],
    },
  ];

  it("labels who said what", () => {
    expect(conversationAsText(messages)).toBe(
      [
        "Uživatel: Tady je zápis. [příloha: zapis.pdf]",
        "Dalimil: [nástroj: Soubor přečten] Přečetl jsem ho.",
        "Uživatel (Claude Code): Napiš úvod.",
        "Claude Code: [akce: Zapsáno: Úvod] Hotovo.",
      ].join("\n\n"),
    );
  });

  it("drops the oldest part of a long conversation and says so", () => {
    const result = conversationAsText(messages, 80);
    expect(result.startsWith("[Starší část rozhovoru vynechána.]")).toBe(true);
    expect(result).toContain("Claude Code: [akce: Zapsáno: Úvod] Hotovo.");
    expect(result).not.toContain("zapis.pdf");
  });

  it("stays within the limit together with the note", () => {
    for (const max of [60, 80, 100, 120, 150, 200]) {
      expect(conversationAsText(messages, max).length).toBeLessThanOrEqual(max);
    }
  });
});

describe("isLinkLive", () => {
  it("is live for two hours after the last activity", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    const at = (ms: number) => ({
      lastActivityAt: new Date(now.getTime() - ms),
    });
    expect(isLinkLive(at(LINK_TTL_MS - 1000), now)).toBe(true);
    expect(isLinkLive(at(LINK_TTL_MS + 1000), now)).toBe(false);
  });
});
