import { describe, it, expect, vi } from "vitest";
import type { Container } from "@/container";

const findYearDocuments = vi.hoisted(() => vi.fn());
const readWebsiteDocument = vi.hoisted(() => vi.fn());
vi.mock("@/application/use-cases/website-documents", () => ({
  findYearDocuments,
  readWebsiteDocument,
}));

const { createReadWebsiteDocumentsTool, MAX_DOCUMENTS_PER_CALL } =
  await import("../read-website-documents-tool");

const doc = (n: number) => ({
  url: `https://obec.cz/f/zapis-${n}.pdf`,
  label: `Zápis č. ${n}`,
});

function setup(readUrls: string[] = []) {
  const written: { type: string; data: unknown }[] = [];
  const sources: { id: string; municipalityId: string; adapterId: string }[] =
    [];
  const tool = createReadWebsiteDocumentsTool({
    container: {
      knowledgeItemRepository: {
        findByMunicipality: vi.fn(async () =>
          readUrls.map((sourceUrl) => ({ sourceUrl })),
        ),
      },
      municipalitySourceRepository: {
        findByMunicipalityAndAdapter: vi.fn(
          async (municipalityId: string, adapterId: string) =>
            sources.find(
              (s) =>
                s.municipalityId === municipalityId &&
                s.adapterId === adapterId,
            ) ?? null,
        ),
        create: vi.fn(async (data: Omit<(typeof sources)[0], "id">) => {
          const source = { ...data, id: `s${sources.length + 1}` };
          sources.push(source);
          return source;
        }),
        update: vi.fn(async (id: string, data: object) =>
          Object.assign(sources.find((s) => s.id === id)!, data),
        ),
      },
    } as unknown as Container,
    municipalityId: "m1",
    userId: "u1",
    year: 2024,
    writer: {
      write: (p) => {
        written.push(p as unknown as { type: string; data: unknown });
      },
    },
  });
  return { tool, written };
}

const call = { toolCallId: "t1", messages: [] };

describe("readWebsiteDocuments", () => {
  it("reads the year's documents it has not read yet and shows each", async () => {
    findYearDocuments.mockResolvedValue({
      read: true,
      documents: [doc(1), doc(2), doc(3)],
    });
    readWebsiteDocument.mockImplementation(async (_c, input) =>
      input.label === "Zápis č. 3"
        ? { ok: false, error: "Dokument se nepodařilo stáhnout." }
        : { ok: true, items: 4 },
    );
    const { tool, written } = setup([doc(1).url]);

    const result = await tool.execute!({}, call);

    expect(readWebsiteDocument).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      ok: true,
      found: 3,
      alreadyRead: 1,
      read: [
        { document: "Zápis č. 2", items: 4 },
        { document: "Zápis č. 3", error: "Dokument se nepodařilo stáhnout." },
      ],
      remaining: 0,
    });
    expect(written).toContainEqual(
      expect.objectContaining({
        type: "data-activity",
        data: {
          toolCallId: "t1",
          item: {
            label: "Zápis č. 2",
            href: doc(2).url,
            state: "done",
            note: "4 položky",
          },
        },
      }),
    );
  });

  it("reads a few documents at a time and says how many are left", async () => {
    readWebsiteDocument.mockReset();
    readWebsiteDocument.mockResolvedValue({ ok: true, items: 1 });
    findYearDocuments.mockResolvedValue({
      read: true,
      documents: Array.from({ length: MAX_DOCUMENTS_PER_CALL + 3 }, (_, i) =>
        doc(i + 1),
      ),
    });
    const result = await setup().tool.execute!({}, call);
    expect(readWebsiteDocument).toHaveBeenCalledTimes(MAX_DOCUMENTS_PER_CALL);
    expect(result).toMatchObject({ remaining: 3 });
    expect((result as { note: string }).note).toMatch(
      /readWebsiteDocuments again/,
    );
  });

  it("leaves a document to a call that is reading it already", async () => {
    readWebsiteDocument.mockReset();
    let finish: () => void = () => {};
    readWebsiteDocument.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ ok: true, items: 2 });
        }),
    );
    findYearDocuments.mockResolvedValue({ read: true, documents: [doc(1)] });

    const first = setup().tool.execute!({}, call);
    await vi.waitFor(() => expect(readWebsiteDocument).toHaveBeenCalled());
    const second = await setup().tool.execute!({}, call);
    finish();
    await first;

    expect(readWebsiteDocument).toHaveBeenCalledTimes(1);
    expect(second).toMatchObject({ read: [], inProgress: 1, remaining: 0 });
    expect((second as { note: string }).note).toMatch(/already being read/);
  });

  it("does not read again a document that gave nothing", async () => {
    readWebsiteDocument.mockReset();
    readWebsiteDocument.mockResolvedValue({ ok: true, items: 0 });
    findYearDocuments.mockResolvedValue({ read: true, documents: [doc(1)] });
    const { tool } = setup();

    await tool.execute!({}, call);
    const again = await tool.execute!({}, call);

    expect(readWebsiteDocument).toHaveBeenCalledTimes(1);
    expect(again).toMatchObject({ alreadyRead: 1, read: [], remaining: 0 });
  });

  it("asks for the website to be read first", async () => {
    findYearDocuments.mockResolvedValue({ read: false, documents: [] });
    expect(await setup().tool.execute!({}, call)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/readWebsite/),
    });
  });
});
