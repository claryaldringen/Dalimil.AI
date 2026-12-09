import { describe, expect, it, vi } from "vitest";
import { HELPER_MODEL_ID } from "@/lib/constants";
import { createTemplateFromSource } from "../template-from-source";

const PROFILE_JSON = JSON.stringify({
  structure: {
    sectionTree: ["Úvod", "Samospráva", "Školství", "Různé"].map((name) => ({
      name,
      description: `Co patří do kapitoly ${name}.`,
    })),
  },
  style: { tone: "věcný", person: "třetí osoba" },
});

const PDF = Buffer.from("%PDF-1.4 kronika");

function setup(options: { styleText?: string | null; profile?: string } = {}) {
  const uploads: Record<string, object> = {
    u1: {
      id: "u1",
      municipalityId: "m1",
      fileName: "kronika-2019.pdf",
      mimeType: "application/pdf",
      storagePath: "m1/u1.pdf",
      status: "completed",
      extractedText: "Kronika 2019 …",
    },
    uProcessing: {
      id: "uProcessing",
      municipalityId: "m1",
      mimeType: "application/pdf",
      storagePath: "m1/up.pdf",
      status: "processing",
      extractedText: null,
    },
    uEmpty: {
      id: "uEmpty",
      municipalityId: "m1",
      mimeType: "application/pdf",
      storagePath: "m1/ue.pdf",
      status: "completed",
      extractedText: "",
    },
    uOther: {
      id: "uOther",
      municipalityId: "m2",
      mimeType: "application/pdf",
      storagePath: "m2/uo.pdf",
      status: "completed",
      extractedText: "Cizí kronika",
    },
  };
  const deps = {
    uploadRepository: {
      findById: vi.fn(async (id: string) => uploads[id] ?? null),
      update: vi.fn(async () => ({})),
    },
    knowledgeItemRepository: {
      findByMunicipality: vi.fn(async () => [
        { id: "k1", sourceType: "upload", sourceId: "u1" },
        { id: "k2", sourceType: "upload", sourceId: "u1" },
        { id: "k3", sourceType: "upload", sourceId: "u2" },
      ]),
      delete: vi.fn(async (_id: string) => {}),
    },
    municipalityRepository: {
      findById: vi.fn(async () => ({
        id: "m1",
        chronicleStyleText: options.styleText ?? null,
      })),
      update: vi.fn(async () => ({})),
    },
    fileStorageService: { read: vi.fn(async () => PDF) },
    documentExtractorService: {
      extractText: vi.fn(async () => ({ text: "  ", method: "parse" })),
      extractHtml: vi.fn(async () => null),
      supportsMimeType: vi.fn((mime: string) => mime === "application/pdf"),
    },
    styleProfileService: {
      extractStyleProfile: vi.fn(async () => options.profile ?? PROFILE_JSON),
    },
    crawlerService: { fetchFile: vi.fn(async () => null) },
  };
  return deps;
}

const fromUpload = (uploadId: string, replaceExisting = false) => ({
  municipalityId: "m1",
  source: { uploadId },
  replaceExisting,
});

describe("createTemplateFromSource", () => {
  it("turns an uploaded older chronicle into the template and removes its materials", async () => {
    const deps = setup();
    const r = await createTemplateFromSource(deps as never, fromUpload("u1"));
    expect(r).toMatchObject({ ok: true, removedMaterials: 2 });
    if (!r.ok) throw new Error(r.error);
    expect(r.template.chapters.map((c) => c.name)).toEqual([
      "Úvod",
      "Samospráva",
      "Školství",
      "Různé",
    ]);
    expect(r.style).toContain("věcný");
    expect(
      deps.knowledgeItemRepository.delete.mock.calls.map((c) => c[0]).sort(),
    ).toEqual(["k1", "k2"]);
    // The file no longer says it gave materials.
    expect(deps.uploadRepository.update).toHaveBeenCalledWith("u1", {
      documentType: "older_chronicle",
      itemsCreated: 0,
    });
    expect(deps.styleProfileService.extractStyleProfile).toHaveBeenCalledWith(
      HELPER_MODEL_ID,
      "Kronika 2019 …",
      undefined,
      null,
      PDF,
    );
    expect(deps.municipalityRepository.update).toHaveBeenCalledWith("m1", {
      chronicleStyleText: PROFILE_JSON,
    });
  });

  it("refuses while the file is still processing", async () => {
    const deps = setup();
    const r = await createTemplateFromSource(
      deps as never,
      fromUpload("uProcessing"),
    );
    expect(r).toEqual({
      ok: false,
      error: "Soubor se ještě zpracovává. Počkejte, až bude hotový.",
    });
    expect(deps.styleProfileService.extractStyleProfile).not.toHaveBeenCalled();
    expect(deps.knowledgeItemRepository.delete).not.toHaveBeenCalled();
  });

  it("refuses a file without readable text", async () => {
    const deps = setup();
    const r = await createTemplateFromSource(
      deps as never,
      fromUpload("uEmpty"),
    );
    expect(r).toEqual({ ok: false, error: "V souboru není čitelný text." });
    expect(deps.styleProfileService.extractStyleProfile).not.toHaveBeenCalled();
  });

  it("refuses to replace an existing template without replaceExisting", async () => {
    const deps = setup({ styleText: PROFILE_JSON });
    const r = await createTemplateFromSource(deps as never, fromUpload("u1"));
    expect(r).toEqual({
      ok: false,
      error: "Obec už vzor má. Zeptejte se uživatele, jestli ho nahradit.",
    });
    expect(deps.styleProfileService.extractStyleProfile).not.toHaveBeenCalled();
  });

  it("replaces an existing template when asked", async () => {
    const deps = setup({ styleText: "{}" });
    const r = await createTemplateFromSource(
      deps as never,
      fromUpload("u1", true),
    );
    expect(r.ok).toBe(true);
  });

  it("takes the chapters under a single title heading", async () => {
    const titled = JSON.stringify({
      structure: {
        sectionTree: [
          {
            name: "Kronika obce Testov 2019",
            description: "Celý ročník.",
            children: ["Úvod", "Samospráva", "Školství", "Různé"].map(
              (name) => ({ name, description: `Co patří do ${name}.` }),
            ),
          },
        ],
      },
      style: { tone: "věcný" },
    });
    const deps = setup({ profile: titled });
    const r = await createTemplateFromSource(deps as never, fromUpload("u1"));
    if (!r.ok) throw new Error(r.error);
    expect(r.template.isDefault).toBe(false);
    expect(r.template.chapters.map((c) => c.name)).toEqual([
      "Úvod",
      "Samospráva",
      "Školství",
      "Různé",
    ]);
  });

  it("refuses a chronicle without chapters and keeps its materials", async () => {
    const flat = JSON.stringify({
      structure: {
        sectionTree: [{ name: "Kronika 2019", description: "Celý ročník." }],
      },
      style: { tone: "věcný" },
    });
    const deps = setup({ profile: flat });
    const r = await createTemplateFromSource(deps as never, fromUpload("u1"));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/kapitol/);
    expect(deps.municipalityRepository.update).not.toHaveBeenCalled();
    expect(deps.knowledgeItemRepository.delete).not.toHaveBeenCalled();
  });

  it("refuses a file of another municipality", async () => {
    const deps = setup();
    const r = await createTemplateFromSource(
      deps as never,
      fromUpload("uOther"),
    );
    expect(r).toEqual({ ok: false, error: "Soubor nenalezen." });
  });

  it("reads an older chronicle from a link", async () => {
    const deps = setup();
    deps.crawlerService.fetchFile.mockResolvedValue({
      buffer: PDF,
      mimeType: "application/pdf",
    } as never);
    deps.documentExtractorService.extractText.mockResolvedValue({
      text: "Kronika z webu",
      method: "parse",
    });
    const r = await createTemplateFromSource(deps as never, {
      municipalityId: "m1",
      source: { url: "https://www.obec.cz/kronika-2019.pdf" },
      replaceExisting: false,
    });
    expect(r).toMatchObject({ ok: true, removedMaterials: 0 });
    expect(deps.documentExtractorService.extractText).toHaveBeenCalledWith(
      PDF,
      "application/pdf",
    );
    expect(deps.styleProfileService.extractStyleProfile).toHaveBeenCalledWith(
      HELPER_MODEL_ID,
      "Kronika z webu",
      undefined,
      null,
      PDF,
    );
  });

  it("says so when a link cannot be downloaded or is no document", async () => {
    const deps = setup();
    const link = {
      municipalityId: "m1",
      source: { url: "https://www.obec.cz/x" },
      replaceExisting: false,
    };
    expect(await createTemplateFromSource(deps as never, link)).toEqual({
      ok: false,
      error: "Odkaz se nepodařilo stáhnout.",
    });
    deps.crawlerService.fetchFile.mockResolvedValue({
      buffer: Buffer.from("x"),
      mimeType: "application/zip",
    } as never);
    expect(await createTemplateFromSource(deps as never, link)).toEqual({
      ok: false,
      error: "Na odkazu není dokument, ze kterého by šlo číst.",
    });
  });

  describe("what the user takes from the chronicle", () => {
    const OTHER = JSON.stringify({
      structure: {
        sectionTree: ["Leden", "Únor", "Březen", "Duben"].map((name) => ({
          name,
          description: `Co se stalo v měsíci ${name}.`,
        })),
      },
      style: { tone: "osobní, s humorem", person: "první osoba" },
    });
    const saved = (deps: ReturnType<typeof setup>) =>
      JSON.parse(
        (
          deps.municipalityRepository.update.mock.calls.at(-1) as unknown as [
            string,
            { chronicleStyleText: string },
          ]
        )[1].chronicleStyleText,
      );

    it("takes only the style and keeps the municipality's chapters", async () => {
      const deps = setup({ styleText: PROFILE_JSON, profile: OTHER });
      const r = await createTemplateFromSource(deps as never, {
        ...fromUpload("u1", true),
        take: "style",
      });
      if (!r.ok) throw new Error(r.error);
      expect(r.template.chapters.map((c) => c.name)).toEqual([
        "Úvod",
        "Samospráva",
        "Školství",
        "Různé",
      ]);
      expect(saved(deps).style).toEqual({
        tone: "osobní, s humorem",
        person: "první osoba",
      });
    });

    it("takes only the chapters and keeps the municipality's style", async () => {
      const deps = setup({ styleText: PROFILE_JSON, profile: OTHER });
      const r = await createTemplateFromSource(deps as never, {
        ...fromUpload("u1", true),
        take: "chapters",
      });
      if (!r.ok) throw new Error(r.error);
      expect(r.template.chapters.map((c) => c.name)).toEqual([
        "Leden",
        "Únor",
        "Březen",
        "Duben",
      ]);
      expect(saved(deps).style).toEqual({
        tone: "věcný",
        person: "třetí osoba",
      });
    });

    it("gives a style taken without a template the default chapters", async () => {
      const deps = setup({ profile: OTHER });
      const r = await createTemplateFromSource(deps as never, {
        ...fromUpload("u1"),
        take: "style",
      });
      if (!r.ok) throw new Error(r.error);
      expect(r.template.isDefault).toBe(false);
      expect(r.template.chapters[0].name).toBe("Úvod");
      expect(saved(deps).style.tone).toBe("osobní, s humorem");
    });

    it("takes the style of a chronicle without chapters", async () => {
      const flat = JSON.stringify({
        structure: { sectionTree: [{ name: "Kronika", description: "" }] },
        style: { tone: "literární" },
      });
      const deps = setup({ styleText: PROFILE_JSON, profile: flat });
      const r = await createTemplateFromSource(deps as never, {
        ...fromUpload("u1", true),
        take: "style",
      });
      expect(r.ok).toBe(true);
      expect(saved(deps).style.tone).toBe("literární");
    });

    it("keeps the file's materials when the user wants its content too", async () => {
      const deps = setup();
      const r = await createTemplateFromSource(deps as never, {
        ...fromUpload("u1"),
        keepMaterials: true,
      });
      expect(r).toMatchObject({ ok: true, removedMaterials: 0, materials: 2 });
      expect(deps.knowledgeItemRepository.delete).not.toHaveBeenCalled();
      expect(deps.uploadRepository.update).toHaveBeenCalledWith("u1", {
        documentType: "older_chronicle",
        itemsCreated: 2,
      });
    });
  });
});
