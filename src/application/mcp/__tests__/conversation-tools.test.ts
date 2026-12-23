import { describe, it, expect } from "vitest";
import type { ChronicleUIMessage } from "@/lib/chronicle-chat";
import { conversationTools } from "../conversation-tools";
import { readingTools } from "../reading-tools";
import { writingTools } from "../writing-tools";
import { contentVersion } from "@/lib/content-version";
import { currentUsageScope, type UsageScope } from "@/lib/usage-scope";
import { call, context, entry, fakeContainer } from "./fake-container";

const text = (m: ChronicleUIMessage) =>
  m.parts
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join("");

describe("MCP conversation tools", () => {
  it("offers record_exchange only to clients without the plugin", () => {
    const f = fakeContainer();
    const plugin = conversationTools(
      context(f.container, "claude-code-plugin"),
    );
    expect(plugin.map((t) => t.name)).toEqual(["close_chronicle"]);
    const generic = conversationTools(context(f.container, "generic"));
    expect(generic.map((t) => t.name)).toEqual([
      "close_chronicle",
      "record_exchange",
    ]);
  });

  it("records the exchange and returns what the user wrote in the app meanwhile", async () => {
    const f = fakeContainer();
    const ctx = context(f.container, "generic");
    await call(readingTools(ctx), "open_chronicle", { chronicleId: "e1" });

    // The user writes in the app in the meantime.
    await f.container.chronicleMessageRepository.saveMessages("e1", [
      {
        id: "app-1",
        role: "user",
        message: {
          id: "app-1",
          role: "user",
          parts: [{ type: "text", text: "Nezapomeň na pouť." }],
        },
      },
    ]);

    const first = await call(conversationTools(ctx), "record_exchange", {
      chronicleId: "e1",
      userMessage: "Napiš úvod.",
      reply: "Úvod je napsaný.",
    });
    expect(first).toEqual({
      ok: true,
      newAppMessages: "Uživatel: Nezapomeň na pouť.",
    });
    const all = f.messages();
    expect(all.map((m) => [m.role, m.metadata?.source ?? null])).toEqual([
      ["user", null],
      ["user", "mcp"],
      ["assistant", "mcp"],
    ]);
    expect(text(all[1])).toBe("Napiš úvod.");
    expect(text(all[2])).toBe("Úvod je napsaný.");

    const second = await call(conversationTools(ctx), "record_exchange", {
      chronicleId: "e1",
      userMessage: "Díky.",
      reply: "Rádo se stalo.",
    });
    expect(second).toEqual({ ok: true, newAppMessages: null });
  });

  it("keeps what it passes on from the app within a size limit", async () => {
    const f = fakeContainer();
    const ctx = context(f.container, "generic");
    await call(readingTools(ctx), "open_chronicle", { chronicleId: "e1" });
    await f.container.chronicleMessageRepository.saveMessages("e1", [
      {
        id: "app-1",
        role: "user",
        message: {
          id: "app-1",
          role: "user",
          parts: [{ type: "text", text: "Dlouhá zpráva. ".repeat(3000) }],
        },
      },
      {
        id: "app-2",
        role: "user",
        message: {
          id: "app-2",
          role: "user",
          parts: [{ type: "text", text: "Nezapomeň na pouť." }],
        },
      },
    ]);
    const result = (await call(conversationTools(ctx), "record_exchange", {
      chronicleId: "e1",
      userMessage: "Pokračuj.",
      reply: "Dobře.",
    })) as { newAppMessages: string };
    expect(result.newAppMessages.length).toBeLessThanOrEqual(20_000);
    expect(result.newAppMessages).toContain("Nezapomeň na pouť.");
  });

  it("puts the user's message before the notes of the same turn", async () => {
    const f = fakeContainer({ entries: [entry({ content: "# Úvod" })] });
    const ctx = context(f.container, "generic");
    await call(readingTools(ctx), "open_chronicle", { chronicleId: "e1" });
    await call(writingTools(ctx), "save_section", {
      chronicleId: "e1",
      version: contentVersion("# Úvod"),
      heading: "Úvod",
      content: "# Úvod\n\nText.",
    });
    await call(conversationTools(ctx), "record_exchange", {
      chronicleId: "e1",
      userMessage: "Napiš úvod.",
      reply: "Hotovo.",
    });
    const all = f.messages();
    expect(all).toHaveLength(2);
    expect(all[0].role).toBe("user");
    expect(text(all[0])).toBe("Napiš úvod.");
    expect(all[1].parts.map((p) => p.type)).toEqual(["data-actions", "text"]);
  });

  it("closes a chronicle", async () => {
    const f = fakeContainer();
    const result = await call(
      conversationTools(context(f.container, "claude-code-plugin")),
      "close_chronicle",
      { chronicleId: "e1" },
    );
    expect(result).toEqual({ ok: true });
  });
});

describe("buildMcpTools", () => {
  it("keeps the binding alive on every call that names a chronicle", async () => {
    const { buildMcpTools } = await import("../tools");
    const f = fakeContainer();
    const tools = buildMcpTools(context(f.container, "claude-code-plugin"));
    await call(tools, "read_chronicle", { chronicleId: "e1" });
    await call(tools, "list_chronicles");
    const touch = f.container.externalLinkRepository.touchEntry as unknown as {
      mock: { calls: unknown[][] };
    };
    expect(touch.mock.calls).toEqual([["t1", "e1"]]);
  });

  it("runs a tool for the token's user and the chronicle it names", async () => {
    const { buildMcpTools } = await import("../tools");
    const f = fakeContainer();
    const repo = f.container.chronicleEntryRepository;
    const findById = repo.findById.bind(repo);
    const scopes: UsageScope[] = [];
    repo.findById = async (id) => {
      scopes.push(currentUsageScope());
      return findById(id);
    };
    const tools = buildMcpTools(context(f.container, "claude-code-plugin"));
    await call(tools, "read_chronicle", { chronicleId: "e1" });
    expect(scopes.length).toBeGreaterThan(0);
    for (const scope of scopes) {
      expect(scope).toMatchObject({ userId: "u1", chronicleEntryId: "e1" });
    }
  });

  it("does not keep the binding alive when the chronicle is closed", async () => {
    const { buildMcpTools } = await import("../tools");
    const f = fakeContainer();
    const tools = buildMcpTools(context(f.container, "claude-code-plugin"));
    await call(tools, "close_chronicle", { chronicleId: "e1" });
    const touch = f.container.externalLinkRepository.touchEntry as unknown as {
      mock: { calls: unknown[][] };
    };
    expect(touch.mock.calls).toEqual([]);
  });
});
