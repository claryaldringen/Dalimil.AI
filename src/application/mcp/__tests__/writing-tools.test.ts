import { describe, it, expect, vi, beforeEach } from "vitest";
import { contentVersion } from "@/lib/content-version";
import { resolveSections } from "@/infrastructure/ai/prompts/chronicle-draft";
import type { ChronicleUIMessage } from "@/lib/chronicle-chat";

const { writingTools } = await import("../writing-tools");
const { call, context, entry, fakeContainer } =
  await import("./fake-container");

const CONTENT = "# Úvod\n\nRok začal mrazem.\n\n# Počasí\n\nLéto bylo suché.";
const VERSION = contentVersion(CONTENT);

const template = {
  chapters: ["Úvod", "Obecní samospráva", "Spolky", "Počasí"].map((name) => ({
    name,
    description: `O kapitole ${name}.`,
  })),
  style: { tone: "věcný" },
};

function notes(messages: ChronicleUIMessage[]) {
  return messages.flatMap((m) =>
    m.parts.flatMap((p) =>
      p.type === "data-actions" ? (p.data as { notes: string[] }).notes : [],
    ),
  );
}

function setup(
  client: "generic" | "claude-code-plugin" = "claude-code-plugin",
) {
  const f = fakeContainer({ entries: [entry({ content: CONTENT })] });
  const tools = writingTools(context(f.container, client));
  return { f, tools };
}

describe("MCP writing tools", () => {
  it("tells the agent to carry on with the version a save returns", async () => {
    const f = fakeContainer({ entries: [entry({ content: "# Úvod" })] });
    const tools = writingTools(context(f.container, "claude-code-plugin"));
    for (const name of ["save_section", "save_chronicle", "set_chapters"]) {
      const tool = tools.find((t) => t.name === name)!;
      const schema = tool.inputSchema.version as { description?: string };
      expect(schema.description).toMatch(/each save returns/i);
    }
    const { CHRONICLE_WORKFLOW } =
      await import("@/infrastructure/ai/prompts/chronicle-workflow");
    expect(CHRONICLE_WORKFLOW).toMatch(/each save returns the new version/i);

    // Two saves in a row: the second uses the version the first returned.
    const first = (await call(tools, "save_section", {
      chronicleId: "e1",
      version: contentVersion("# Úvod"),
      heading: "Úvod",
      content: "# Úvod\n\nPrvní.",
    })) as { version: string };
    const second = await call(tools, "save_section", {
      chronicleId: "e1",
      version: first.version,
      heading: "Doprava",
      content: "# Doprava\n\nDruhá.",
    });
    expect(second).toMatchObject({ ok: true });
  });

  it("refuses a stale version", async () => {
    const { f, tools } = setup();
    const result = await call(tools, "save_section", {
      chronicleId: "e1",
      version: contentVersion("# Úvod\n\nStarší text."),
      heading: "Úvod",
      content: "# Úvod\n\nNový úvod.",
    });
    expect(result.ok).toBe(false);
    expect(result.error).toBe(
      "Kronika se mezitím změnila. Načtěte ji znovu (read_chronicle) a změnu udělejte znovu.",
    );
    expect(f.entries[0].content).toBe(CONTENT);
    expect(f.messages()).toHaveLength(0);
  });

  it("replaces only the chapter and notes it", async () => {
    const { f, tools } = setup();
    const result = await call(tools, "save_section", {
      chronicleId: "e1",
      version: VERSION,
      heading: "Úvod",
      content: "# Úvod\n\nRok začal oblevou.",
    });
    expect(result.ok).toBe(true);
    expect(f.entries[0].content).toBe(
      "# Úvod\n\nRok začal oblevou.\n\n# Počasí\n\nLéto bylo suché.",
    );
    expect(result.version).toBe(contentVersion(f.entries[0].content));
    expect(notes(f.messages())).toEqual(["Zapsáno: Úvod"]);
    expect(f.messages()[0].metadata).toEqual({ source: "claude-code" });
  });

  it("adds a chapter that is not in the text yet", async () => {
    const { f, tools } = setup();
    await call(tools, "save_section", {
      chronicleId: "e1",
      version: VERSION,
      heading: "Spolky",
      content: "Hasiči oslavili 120 let.",
    });
    expect(f.entries[0].content).toBe(
      `${CONTENT}\n\n# Spolky\n\nHasiči oslavili 120 let.`,
    );
  });

  it("saves the whole chronicle with a version check", async () => {
    const { f, tools } = setup();
    const stale = await call(tools, "save_chronicle", {
      chronicleId: "e1",
      version: "x",
      content: "# Úvod",
    });
    expect(stale.ok).toBe(false);
    const result = await call(tools, "save_chronicle", {
      chronicleId: "e1",
      version: VERSION,
      content: "# Úvod\n\nNový text.",
    });
    expect(result.ok).toBe(true);
    expect(f.entries[0].content).toBe("# Úvod\n\nNový text.");
    expect(notes(f.messages())).toEqual(["Uložena celá kronika"]);
  });

  it("set_chapters keeps a written chapter", async () => {
    const { f, tools } = setup();
    const result = await call(tools, "set_chapters", {
      chronicleId: "e1",
      version: VERSION,
      outline: [{ heading: "Úvod" }, { heading: "Povodeň" }],
    });
    expect(result.keptWithText).toEqual(["Počasí"]);
    expect(f.entries[0].content).toBe(
      "# Úvod\n\nRok začal mrazem.\n\n# Povodeň\n\n# Počasí\n\nLéto bylo suché.",
    );
    expect(notes(f.messages())).toEqual(["Osnova kapitol upravena"]);
  });

  it("save_template refuses to replace a template without consent", async () => {
    const { f, tools } = setup();
    f.municipality.chronicleStyleText = "Starší popis stylu.";
    const result = await call(tools, "save_template", {
      template,
      replaceExisting: false,
      chronicleId: "e1",
    });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("replaceExisting: true");
    expect(f.municipality.chronicleStyleText).toBe("Starší popis stylu.");
  });

  it("save_template saves a template the writer reads", async () => {
    const { f, tools } = setup();
    const result = await call(tools, "save_template", {
      template,
      replaceExisting: false,
      chronicleId: "e1",
    });
    expect(result.ok).toBe(true);
    expect(
      resolveSections(f.municipality.chronicleStyleText!).map((s) => s.name),
    ).toEqual(["Úvod", "Obecní samospráva", "Spolky", "Počasí"]);
    expect(notes(f.messages())).toEqual(["Uložen vzor kroniky"]);
  });

  it("add_document stores a material from Claude Code", async () => {
    const { f, tools } = setup();
    const result = await call(tools, "add_document", {
      chronicleId: "e1",
      title: "Zápis ze zastupitelstva 3/2025",
      text: "Zastupitelstvo schválilo rozpočet.",
      date: "2025-03-12",
      category: "zastupitelstvo",
    });
    expect(result.ok).toBe(true);
    const item = f.items.at(-1)!;
    expect(item).toMatchObject({
      municipalityId: "m1",
      title: "Zápis ze zastupitelstva 3/2025",
      content: "Zastupitelstvo schválilo rozpočet.",
      type: "document_excerpt",
      category: "zastupitelstvo",
      sourceType: "external",
      createdBy: "u1",
    });
    expect(item.date?.getFullYear()).toBe(2025);
    // Marked with the chronicle's year, so an undated one counts for it too.
    expect(item.metadata).toEqual({ year: 2025 });
    expect(notes(f.messages())).toEqual([
      "Přidán podklad: Zápis ze zastupitelstva 3/2025",
    ]);
  });

  it("save_facts stores the answers", async () => {
    const { f, tools } = setup("generic");
    const result = await call(tools, "save_facts", {
      chronicleId: "e1",
      items: [
        {
          title: "Pouť",
          content: "Pouť se konala 12. 7.",
          type: "event",
          category: "kultura",
          date: "2025-07-12",
        },
      ],
    });
    expect(result).toMatchObject({ success: true, created: 1 });
    expect(notes(f.messages())).toEqual(["Uloženo údajů: 1"]);
    expect(f.messages()[0].metadata).toEqual({ source: "mcp" });
  });

  it("read_page returns what a page says and saves nothing", async () => {
    const { f, tools } = setup();
    const fetchPage = vi.fn(async () => ({
      html: `<html><head><title>Pouť</title></head><body><nav>Kontakt</nav><main><p>${"Pouť se konala 26. července na návsi. ".repeat(6)}</p></main></body></html>`,
      httpStatus: 200,
    }));
    Object.assign(f.container, { crawlerService: { fetchPage } });
    const result = await call(tools, "read_page", {
      chronicleId: "e1",
      url: "https://farnost.cz/pout",
    });
    expect(result).toMatchObject({ ok: true, title: "Pouť" });
    const text = (result as { text: string }).text;
    expect(text).toContain("Pouť se konala 26. července na návsi.");
    expect(text).not.toContain("Kontakt");
    expect(f.items).toHaveLength(0);
    expect(notes(f.messages())).toEqual([
      "Přečtena stránka: https://farnost.cz/pout",
    ]);
  });

  it("has no tool that downloads public data", () => {
    const { tools } = setup();
    expect(tools.map((t) => t.name)).not.toContain("fetch_public_data");
  });

  it("does not write into a chronicle of another municipality", async () => {
    const { tools } = setup();
    await expect(
      call(tools, "save_section", {
        chronicleId: "e-other",
        version: VERSION,
        heading: "Úvod",
        content: "x",
      }),
    ).rejects.toThrow();
  });
});

describe("MCP writing tools and payment", () => {
  const PAYMENT =
    "Psaní kroniky je placené – zaplaťte ji prosím v aplikaci Dalimil.";
  const unpaid = ["free", "needs-payment", "exhausted"] as const;

  function setupIn(billing: (typeof unpaid)[number] | "paid") {
    const f = fakeContainer({
      entries: [entry({ content: CONTENT })],
      billing,
    });
    return { f, tools: writingTools(context(f.container)) };
  }

  it.each(unpaid)(
    "does not write the text of a chronicle that is %s",
    async (state) => {
      const { f, tools } = setupIn(state);
      const section = await call(tools, "save_section", {
        chronicleId: "e1",
        version: VERSION,
        heading: "Úvod",
        content: "# Úvod\n\nNový úvod.",
      });
      const whole = await call(tools, "save_chronicle", {
        chronicleId: "e1",
        version: VERSION,
        content: "# Úvod\n\nNový text.",
      });
      for (const result of [section, whole]) {
        expect(result).toEqual({ ok: false, error: PAYMENT });
      }
      expect(f.entries[0].content).toBe(CONTENT);
      expect(
        f.container.chronicleEntryRepository.update,
      ).not.toHaveBeenCalled();
      expect(f.messages()).toHaveLength(0);
    },
  );

  it("writes the text of a paid chronicle", async () => {
    const { f, tools } = setupIn("paid");
    const result = await call(tools, "save_section", {
      chronicleId: "e1",
      version: VERSION,
      heading: "Úvod",
      content: "# Úvod\n\nNový úvod.",
    });
    expect(result).toMatchObject({ ok: true });
    expect(f.entries[0].content).toContain("Nový úvod.");
  });

  it("does not tell a non-member whether a chronicle is paid", async () => {
    const { tools } = setupIn("needs-payment");
    await expect(
      call(tools, "save_section", {
        chronicleId: "e-other",
        version: VERSION,
        heading: "Úvod",
        content: "x",
      }),
    ).rejects.toThrow();
  });

  it("lays out chapters, template and materials of an unpaid chronicle", async () => {
    // What the free part of the app does too: the outline, the template
    // and the materials of the year. Only the writing is paid.
    const { f, tools } = setupIn("needs-payment");
    expect(
      await call(tools, "set_chapters", {
        chronicleId: "e1",
        version: VERSION,
        outline: [{ heading: "Úvod" }, { heading: "Povodeň" }],
      }),
    ).toMatchObject({ ok: true });
    expect(
      await call(tools, "save_template", {
        template,
        replaceExisting: false,
        chronicleId: "e1",
      }),
    ).toMatchObject({ ok: true });
    expect(
      await call(tools, "add_document", {
        chronicleId: "e1",
        title: "Zápis",
        text: "Zastupitelstvo schválilo rozpočet.",
      }),
    ).toMatchObject({ ok: true });
    expect(
      await call(tools, "save_facts", {
        chronicleId: "e1",
        items: [{ title: "Pouť", content: "Pouť se konala.", type: "event" }],
      }),
    ).toMatchObject({ success: true });
    expect(notes(f.messages())).toHaveLength(4);
  });
});
