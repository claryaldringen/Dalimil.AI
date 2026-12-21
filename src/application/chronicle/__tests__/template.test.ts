import { describe, it, expect, vi } from "vitest";
import {
  DEFAULT_CHRONICLE_SECTIONS,
  resolveSections,
} from "@/infrastructure/ai/prompts/chronicle-draft";
import {
  describeTemplate,
  saveMunicipalityTemplate,
  saveTemplateChanges,
  summarizeStyle,
  templateChapters,
  templateInputSchema,
  templateToStyleText,
  type TemplateInput,
} from "../template";

const chapter = (name: string, children?: { name: string }[]) => ({
  name,
  description: `Co patří do kapitoly ${name}.`,
  ...(children && {
    children: children.map((c) => ({ ...c, description: "Podkapitola." })),
  }),
});

const template: TemplateInput = {
  chapters: [
    chapter("Úvod", [{ name: "Události ve světě" }, { name: "Volby" }]),
    chapter("Obecní samospráva"),
    chapter("Škola a školka"),
    chapter("Spolky"),
    chapter("Počasí"),
  ],
  style: { tone: "věcný, vlídný", person: "třetí osoba", formality: 4 },
};

describe("templateInputSchema", () => {
  it("needs at least four chapters", () => {
    expect(
      templateInputSchema.safeParse({
        ...template,
        chapters: template.chapters.slice(0, 3),
      }).success,
    ).toBe(false);
    expect(
      templateInputSchema.safeParse({
        ...template,
        chapters: template.chapters.slice(0, 4),
      }).success,
    ).toBe(true);
  });

  it("rejects a formality outside 1–5", () => {
    expect(
      templateInputSchema.safeParse({
        ...template,
        style: { formality: 7 },
      }).success,
    ).toBe(false);
  });
});

describe("templateToStyleText", () => {
  it("is read back by resolveSections with the same chapters in order", () => {
    const sections = resolveSections(templateToStyleText(template));
    expect(sections.map((s) => s.name)).toEqual([
      "Úvod",
      "Obecní samospráva",
      "Škola a školka",
      "Spolky",
      "Počasí",
    ]);
    expect(sections[0].children?.map((c) => c.name)).toEqual([
      "Události ve světě",
      "Volby",
    ]);
    expect(sections[2].description).toBe(
      "Co patří do kapitoly Škola a školka.",
    );
  });

  it("keeps the style", () => {
    const parsed = JSON.parse(templateToStyleText(template));
    expect(parsed.style).toEqual(template.style);
  });
});

describe("describeTemplate", () => {
  it("lists the default chapters when there is no template", () => {
    const result = describeTemplate(null);
    expect(result.isDefault).toBe(true);
    expect(result.chapters[0].name).toBe("Úvod");
    expect(result.chapters.length).toBeGreaterThanOrEqual(4);
  });

  it("follows the chroniclers' guide in the default chapters", () => {
    const chapters = describeTemplate(null).chapters;
    const names = chapters.map((c) => c.name);
    expect(names.indexOf("Školství")).toBeGreaterThan(
      names.indexOf("Veřejný život v obci"),
    );
    expect(names.indexOf("Sociální a zdravotní záležitosti")).toBe(
      names.indexOf("Školství") + 1,
    );
    const national = chapters[0].children.find((c) =>
      c.name.includes("České republice"),
    )!;
    expect(national.description).toMatch(/nejvýš pět/i);
    expect(national.description).toMatch(/obc/);
    const weather = chapters.find((c) => c.name === "Počasí")!;
    expect(weather.description).toMatch(/vybočil|mimořádn/i);
    // The council's work is told, not copied from its minutes.
    const council = chapters
      .flatMap((c) => c.children)
      .find((c) => c.name === "Činnost obecního zastupitelstva")!;
    expect(council.description).toMatch(/ne zápis bod po bodu/i);
  });

  it("treats a plain-text style profile as having no chapters", () => {
    const result = describeTemplate("Kronika je psána věcně, ve třetí osobě.");
    expect(result.isDefault).toBe(true);
  });

  it("lists the chapters of a saved template", () => {
    const result = describeTemplate(templateToStyleText(template));
    expect(result.isDefault).toBe(false);
    expect(result.chapters.map((c) => c.name)).toEqual([
      "Úvod",
      "Obecní samospráva",
      "Škola a školka",
      "Spolky",
      "Počasí",
    ]);
    expect(result.chapters[0].children).toEqual([
      { name: "Události ve světě", description: "Podkapitola." },
      { name: "Volby", description: "Podkapitola." },
    ]);
    expect(result.chapters[1].children).toEqual([]);
  });
});

describe("templateChapters", () => {
  it("lists the default chapters without a template", () => {
    const chapters = templateChapters(null);
    expect(chapters).toHaveLength(DEFAULT_CHRONICLE_SECTIONS.length);
    expect(chapters[0]).toEqual({
      heading: DEFAULT_CHRONICLE_SECTIONS[0].name,
      children: DEFAULT_CHRONICLE_SECTIONS[0].children?.map((c) => ({
        heading: c.name,
      })),
    });
  });

  it("lists the municipality's own chapters", () => {
    const styleText = templateToStyleText({
      chapters: [
        chapter("Úvod"),
        chapter("Školství", [{ name: "Mateřská škola" }]),
        chapter("Kultura"),
        chapter("Různé"),
      ],
      style: {},
    } as TemplateInput);
    expect(templateChapters(styleText).map((c) => c.heading)).toEqual([
      "Úvod",
      "Školství",
      "Kultura",
      "Různé",
    ]);
    expect(templateChapters(styleText)[1].children).toEqual([
      { heading: "Mateřská škola" },
    ]);
  });
});

describe("summarizeStyle", () => {
  it("names the style fields", () => {
    expect(
      summarizeStyle(
        JSON.stringify({ style: { tone: "věcný", person: "třetí osoba" } }),
      ),
    ).toBe("Tón: věcný; Osoba: třetí osoba");
    expect(summarizeStyle(null)).toBe("");
  });
});

describe("saveMunicipalityTemplate", () => {
  const repo = (styleText: string | null) => ({
    findById: vi.fn(async () => ({ id: "m1", chronicleStyleText: styleText })),
    update: vi.fn(async () => ({})),
  });

  it("refuses to overwrite without replaceExisting", async () => {
    const municipalityRepository = repo("{}");
    const r = await saveMunicipalityTemplate(
      { municipalityRepository } as never,
      "m1",
      templateToStyleText(template),
      false,
    );
    expect(r).toEqual({ ok: false, reason: "template-exists" });
    expect(municipalityRepository.update).not.toHaveBeenCalled();
  });

  it("saves the template and describes it", async () => {
    const municipalityRepository = repo(null);
    const styleText = templateToStyleText(template);
    const r = await saveMunicipalityTemplate(
      { municipalityRepository } as never,
      "m1",
      styleText,
      false,
    );
    expect(municipalityRepository.update).toHaveBeenCalledWith("m1", {
      chronicleStyleText: styleText,
    });
    expect(r.ok && r.template.chapters[0].name).toBe("Úvod");
  });
});

describe("saveTemplateChanges", () => {
  const stored = JSON.stringify({
    structure: {
      sectionTree: [
        {
          name: "Úvod",
          description: "Počet obyvatel a podklady zápisu.",
          lengthGuidance: "Dva odstavce.",
          typicalPhrases: ["Zápis pořizuji na základě…"],
          keyTerms: ["obecní úřad"],
          children: [{ name: "Volby", description: "Výsledky voleb v obci." }],
        },
        { name: "Samospráva", description: "Zasedání zastupitelstva." },
        { name: "Školství", description: "Mateřská škola." },
        { name: "Různé", description: "Drobné zprávy." },
      ],
    },
    style: { tone: "věcný", person: "třetí osoba", formality: 4 },
  });

  it("keeps what the template says about chapters the change leaves as they are", async () => {
    const municipalityRepository = {
      findById: vi.fn(async () => ({ id: "m1", chronicleStyleText: stored })),
      update: vi.fn(async () => ({})),
    };
    const r = await saveTemplateChanges(
      { municipalityRepository } as never,
      "m1",
      {
        chapters: [
          { name: "úvod" },
          { name: "Samospráva" },
          { name: "Školství", description: "Mateřská a základní škola." },
          { name: "Sport", description: "Sportovní akce a úspěchy." },
          { name: "Různé" },
        ],
        style: { tone: "věcný, vlídný" },
      },
      true,
    );
    expect(r.ok).toBe(true);
    const saved = JSON.parse(
      (
        municipalityRepository.update.mock.calls[0] as unknown as [
          string,
          { chronicleStyleText: string },
        ]
      )[1].chronicleStyleText,
    );
    const [uvod, samosprava, skolstvi, sport] = saved.structure.sectionTree;
    expect(uvod).toEqual({
      name: "úvod",
      description: "Počet obyvatel a podklady zápisu.",
      lengthGuidance: "Dva odstavce.",
      typicalPhrases: ["Zápis pořizuji na základě…"],
      keyTerms: ["obecní úřad"],
      children: [{ name: "Volby", description: "Výsledky voleb v obci." }],
    });
    expect(samosprava.description).toBe("Zasedání zastupitelstva.");
    expect(skolstvi.description).toBe("Mateřská a základní škola.");
    expect(sport).toEqual({
      name: "Sport",
      description: "Sportovní akce a úspěchy.",
    });
    expect(saved.structure.sectionTree).toHaveLength(5);
    expect(saved.style).toEqual({
      tone: "věcný, vlídný",
      person: "třetí osoba",
      formality: 4,
    });
  });

  it("refuses to replace a template without replaceExisting", async () => {
    const municipalityRepository = {
      findById: vi.fn(async () => ({ id: "m1", chronicleStyleText: stored })),
      update: vi.fn(async () => ({})),
    };
    const r = await saveTemplateChanges(
      { municipalityRepository } as never,
      "m1",
      { chapters: template.chapters, style: {} },
      false,
    );
    expect(r).toEqual({ ok: false, reason: "template-exists" });
    expect(municipalityRepository.update).not.toHaveBeenCalled();
  });
});

describe("the default chapters by the kind of municipality", () => {
  const names = (municipalityName?: string) =>
    describeTemplate(null, municipalityName).chapters.flatMap((ch) => [
      ch.name,
      ...ch.children.map((c) => c.name),
    ]);

  it("gives a village the village's names", () => {
    expect(names("Obec Oslavice")).toContain("Obecní úřad");
    expect(names()).toContain("Zastupitelstvo obce");
  });

  it("gives a town a town hall and a town council", () => {
    const town = names("Město Štíty");
    expect(town).toEqual(
      expect.arrayContaining([
        "Záležitosti města",
        "Zastupitelstvo města",
        "Městský úřad",
        "Činnost zastupitelstva města",
        "Hospodaření města",
        "Veřejný život ve městě",
      ]),
    );
    expect(town.join(" ")).not.toMatch(/obecn|\bobc[ei]\b/i);
    expect(names("Statutární město Opava")).toContain("Městský úřad");
  });

  it("gives a market town its own names", () => {
    expect(names("Městys Křtiny")).toEqual(
      expect.arrayContaining(["Úřad městyse", "Veřejný život v městysi"]),
    );
  });

  it("still calls them the default template", () => {
    expect(describeTemplate(null, "Město Štíty").isDefault).toBe(true);
    expect(describeTemplate(null, "Obec Oslavice").isDefault).toBe(true);
  });

  it("puts the town's names into an empty chronicle", () => {
    expect(
      templateChapters(null, "Město Štíty").map((ch) => ch.heading),
    ).toContain("Hospodaření města");
  });
});
