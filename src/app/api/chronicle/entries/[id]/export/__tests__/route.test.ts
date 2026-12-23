// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import mammoth from "mammoth";
import {
  PAYMENTS_OFF,
  billingIn,
} from "@/application/billing/__tests__/fake-billing";
import {
  chronicleAccess,
  type AccessState,
} from "@/application/billing/chronicle-access";

const CONTENT = `# Hospodaření obce

Celkové příjmy obce činily 7 710 836 Kč.

| Pořadí | Položka | Částka |
|---|---|---|
| 1. | Daň z nemovitých věcí | 1 883 773 Kč |
| 2. | Neinvestiční přijaté transfery | 683 240,50 Kč |`;

vi.mock("@/app/api/_lib/session", () => ({
  sessionChronicle: async (id: string) => ({
    ok: true,
    userId: "u1",
    entry: {
      id,
      municipalityId: "m1",
      title: "Kronika 2024",
      year: 2024,
      period: null,
      content: CONTENT,
    },
  }),
}));
let billing: object = PAYMENTS_OFF;
vi.mock("@/container", () => ({
  getContainer: () => ({
    ...billing,
    chronicleEntryRepository: {
      findById: async () => ({ grandfathered: false }),
    },
    municipalityRepository: { findById: async () => ({ name: "Račice" }) },
  }),
}));

const { GET } = await import("../route");
const download = (format: string) =>
  GET(
    new Request(
      `http://localhost/api/chronicle/entries/e1234567890/export?format=${format}`,
    ),
    { params: Promise.resolve({ id: "e1234567890" }) },
  );

describe("GET /api/chronicle/entries/[id]/export", () => {
  it("gives the Markdown unchanged", async () => {
    const res = await download("md");
    expect(res.headers.get("Content-Type")).toBe(
      "text/markdown; charset=utf-8",
    );
    expect(await res.text()).toBe(
      `# Kronika 2024\n\n**Račice** – 2024\n\n${CONTENT}`,
    );
  });

  it("gives plain text with the table in columns", async () => {
    const res = await download("txt");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="kronika-2024-e1234567.txt"',
    );
    const text = await res.text();
    expect(text.startsWith("Kronika 2024\nRačice – 2024\n\n")).toBe(true);
    expect(text).toContain(
      [
        "Pořadí | Položka                        | Částka",
        "-------+--------------------------------+--------------",
        "1.     | Daň z nemovitých věcí          | 1 883 773 Kč",
        "2.     | Neinvestiční přijaté transfery | 683 240,50 Kč",
      ].join("\n"),
    );
    expect(text).not.toContain("# ");
  });

  it("gives a Word document with a real table", async () => {
    const res = await download("docx");
    expect(res.headers.get("Content-Type")).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    const html = (
      await mammoth.convertToHtml({
        buffer: Buffer.from(await res.arrayBuffer()),
      })
    ).value;
    expect(html).toContain("<table>");
    expect(html).toContain("<p>1 883 773 Kč</p>");
    expect(html).toContain("<h1>Hospodaření obce</h1>");
  });
});

describe("GET /api/chronicle/entries/[id]/export and payment", () => {
  it.each(["free", "needs-payment", "paid", "exhausted"] as const)(
    "exports the chronicle when it is %s",
    async (state: AccessState) => {
      billing = billingIn(state);
      const { getContainer } = await import("@/container");
      expect(
        (await chronicleAccess(getContainer(), "e1234567890", "production"))
          .state,
      ).toBe(state);
      for (const format of ["md", "txt", "docx"]) {
        expect((await download(format)).status).toBe(200);
      }
    },
  );
});
