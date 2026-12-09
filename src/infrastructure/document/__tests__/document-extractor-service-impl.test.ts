import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MockLanguageModelV3 } from "ai/test";
import { OfficeConverter } from "officeparser";

const visionModel = new MockLanguageModelV3({
  doGenerate: async () => ({
    content: [{ type: "text", text: "Na fotce je pouť na návsi, rok 2025." }],
    finishReason: { unified: "stop", raw: undefined },
    usage: {
      inputTokens: {
        total: 1,
        noCache: 1,
        cacheRead: undefined,
        cacheWrite: undefined,
      },
      outputTokens: { total: 1, text: 1, reasoning: undefined },
    },
    warnings: [],
  }),
});
const languageModel = vi.fn(() => visionModel);
vi.mock("@/infrastructure/ai/provider-registry", () => ({
  registry: { languageModel },
}));

const { DocumentExtractorServiceImpl } =
  await import("../document-extractor-service-impl");

const HAIKU = "anthropic:claude-haiku-5-5";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/** A valid one-page PDF with no text layer, like a scan. */
function blankPdf(): Buffer {
  return pdfOf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>",
  ]);
}

/** A PDF with a line of text (ASCII) on each page. */
function textPdf(pages: string[]): Buffer {
  const pageIds = pages.map((_, i) => 4 + i * 2);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  pages.forEach((line, i) => {
    const stream = `BT /F1 10 Tf 10 100 Td (${line}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageIds[i] + 1} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
  });
  return pdfOf(objects);
}

function pdfOf(objects: string[]): Buffer {
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) pdf += `${String(o).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

function sentFile() {
  const call = visionModel.doGenerateCalls.at(-1)!;
  const user = call.prompt.find((m) => m.role === "user")!;
  return (user.content as { type: string; mediaType?: string }[]).find(
    (p) => p.type === "file",
  );
}

const NEW_TYPES = [
  "image/heic",
  "image/heif",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
];

const MARKDOWN = Buffer.from(
  "# Zastupitelstvo\n\nZastupitelstvo schválilo rozpočet obce na rok 2025.\n\n| Akce | Datum |\n| --- | --- |\n| Pouť | 15. 8. 2025 |\n",
);

async function fixture(format: "xlsx" | "ods" | "odt" | "pptx") {
  const { value } = await OfficeConverter.convert(MARKDOWN, format, {
    parseConfig: { fileType: "md" },
  } as never);
  return Buffer.from(value as unknown as Uint8Array);
}

describe("DocumentExtractorServiceImpl", () => {
  const extractor = new DocumentExtractorServiceImpl();

  it("reads the text of a PDF without page markers", async () => {
    const result = await extractor.extractText(
      textPdf([
        "Zastupitelstvo schvalilo rozpocet obce na rok 2024.",
        "V cervnu se konala pout na navsi u kaple.",
      ]),
      "application/pdf",
    );
    expect(result.method).toBe("parse");
    expect(result.text).toContain("rozpocet obce na rok 2024.");
    expect(result.text).toContain("pout na navsi u kaple.");
    expect(result.text).not.toMatch(/of 2/);
  });

  it.each(NEW_TYPES)("supports %s", (mimeType) => {
    expect(extractor.supportsMimeType(mimeType)).toBe(true);
  });

  it.each([
    ["odt", "application/vnd.oasis.opendocument.text", "schválilo rozpočet"],
    [
      "xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Pouť",
    ],
    ["ods", "application/vnd.oasis.opendocument.spreadsheet", "Pouť"],
    [
      "pptx",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "schválilo rozpočet",
    ],
  ] as const)("reads the text of %s", async (format, mimeType, expected) => {
    const file = await fixture(format);
    const result = await extractor.extractText(file, mimeType);
    expect(result.method).toBe("parse");
    expect(result.text).toContain(expected);
  });
});

describe("reading photos and scans", () => {
  const extractor = new DocumentExtractorServiceImpl();
  beforeEach(() => {
    visionModel.doGenerateCalls.length = 0;
    languageModel.mockClear();
  });

  it("reads a photo with the given model", async () => {
    const result = await extractor.extractText(PNG, "image/png", HAIKU);
    expect(result).toEqual({
      text: "Na fotce je pouť na návsi, rok 2025.",
      method: "vision",
    });
    expect(languageModel).toHaveBeenCalledWith(HAIKU);
    expect(sentFile()?.mediaType).toBe("image/png");
  });

  it("converts a HEIC photo to JPEG before reading it", async () => {
    const heic = readFileSync(join(__dirname, "fixtures", "photo.heic"));
    const result = await extractor.extractText(heic, "image/heic", HAIKU);
    expect(result.method).toBe("vision");
    expect(sentFile()?.mediaType).toBe("image/jpeg");
  });

  it("reads a scanned PDF (almost no text layer) with the model", async () => {
    const result = await extractor.extractText(
      blankPdf(),
      "application/pdf",
      HAIKU,
    );
    expect(result.method).toBe("vision");
    expect(result.text).toContain("pouť na návsi");
    expect(sentFile()?.mediaType).toBe("application/pdf");
  });

  it("gives no text for a photo when no model is given", async () => {
    const result = await extractor.extractText(PNG, "image/png");
    expect(result).toEqual({ text: "", method: "vision" });
    expect(languageModel).not.toHaveBeenCalled();
  });
});
