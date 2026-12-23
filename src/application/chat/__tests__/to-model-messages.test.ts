import { describe, it, expect } from "vitest";
import { tool, type UIMessage } from "ai";
import { z } from "zod";
import { anthropic } from "@ai-sdk/anthropic";
import { toModelMessages } from "../to-model-messages";

const webSearchTool = anthropic.tools.webSearch_20250305({ maxUses: 3 });

const chronicleTools = {
  readChronicle: tool({
    description: "Read",
    inputSchema: z.object({}),
    execute: async () => ({ ok: true }),
  }),
};

const describeUploads = async (ids: string[]) =>
  new Map(ids.map((id) => [id, `Note for ${id}`]));

describe("toModelMessages", () => {
  it("turns attachment references into notes", async () => {
    const messages = [
      {
        id: "m1",
        role: "user",
        parts: [
          { type: "text", text: "Tady jsou zpravodaje." },
          {
            type: "data-attachments",
            data: {
              files: [
                {
                  uploadId: "up1",
                  fileName: "a.pdf",
                  mimeType: "application/pdf",
                  fileSize: 1,
                },
                {
                  uploadId: "up2",
                  fileName: "b.pdf",
                  mimeType: "application/pdf",
                  fileSize: 1,
                },
              ],
            },
          },
        ],
      },
    ] as UIMessage[];

    const result = await toModelMessages(messages, {
      tools: chronicleTools,
      describeUploads,
    });

    expect(result).toHaveLength(1);
    const text = JSON.stringify(result[0].content);
    expect(text).toContain("Tady jsou zpravodaje.");
    expect(text).toContain("Note for up1");
    expect(text).toContain("Note for up2");
  });

  it("turns a kickoff trigger into an instruction", async () => {
    const messages = [
      {
        id: "k",
        role: "user",
        parts: [{ type: "data-trigger", data: { kind: "kickoff" } }],
      },
    ] as UIMessage[];

    const result = await toModelMessages(messages, {
      tools: chronicleTools,
      describeUploads,
    });
    expect(JSON.stringify(result)).toContain(
      "[The user has just opened Dalimil. Greet them and begin.]",
    );
  });

  it("turns a chronicle-created trigger into an instruction to start", async () => {
    const messages = [
      { id: "u", role: "user", parts: [{ type: "text", text: "Rok 2025" }] },
      {
        id: "c",
        role: "user",
        parts: [{ type: "data-trigger", data: { kind: "chronicle-created" } }],
      },
    ] as UIMessage[];

    const result = await toModelMessages(messages, {
      tools: chronicleTools,
      describeUploads,
    });
    const text = JSON.stringify(result);
    expect(text).toContain("[The chronicle has just been created.");
    expect(text).toContain(
      "read the municipality's website and this year's documents on it",
    );
    // Public data is loaded when the writer writes, not gathered ahead.
    expect(text).not.toContain("public data");
  });

  it("tells Dalimil what to do once the website has been read", async () => {
    const messages = [
      {
        id: "w",
        role: "user",
        parts: [{ type: "data-trigger", data: { kind: "website-read" } }],
      },
    ] as UIMessage[];
    const text = JSON.stringify(
      await toModelMessages(messages, {
        tools: chronicleTools,
        describeUploads,
      }),
    );
    expect(text).toContain("website has now been read");
    expect(text).toContain("readWebsiteDocuments");
    expect(text).toContain("getSources");
  });

  it("tells Dalimil to write what waited for the payment, or else ask what next", async () => {
    // A message refused before the payment was never stored: the trigger
    // may be all Dalimil sees of it.
    const messages = [
      {
        id: "p",
        role: "user",
        parts: [{ type: "data-trigger", data: { kind: "payment-received" } }],
      },
    ] as UIMessage[];
    const text = JSON.stringify(
      await toModelMessages(messages, {
        tools: chronicleTools,
        describeUploads,
      }),
    );
    expect(text).toContain("The user has just paid");
    expect(text).toContain(
      "If the conversation shows they asked for the chronicle or a chapter to be written and it was not written because of the payment",
    );
    expect(text).toContain("writeChronicle or writeSection");
    expect(text).toContain("ask what they want to do next");
    expect(text).toContain("one short sentence");
    expect(text).toContain("Say nothing more about the payment");
    expect(text).not.toMatch(/token|limit|budget/i);
  });

  it("lists the files of an uploads-processed trigger", async () => {
    const messages = [
      {
        id: "t",
        role: "user",
        parts: [
          {
            type: "data-trigger",
            data: { kind: "uploads-processed", uploadIds: ["up1"] },
          },
        ],
      },
    ] as UIMessage[];

    const result = await toModelMessages(messages, {
      tools: chronicleTools,
      describeUploads,
    });
    const text = JSON.stringify(result);
    expect(text).toContain("[These files have finished processing");
    expect(text).toContain("readUpload");
    expect(text).toContain("Note for up1");
  });

  it("drops tool parts of tools this chat does not have", async () => {
    const messages = [
      { id: "u", role: "user", parts: [{ type: "text", text: "Ano" }] },
      {
        id: "a",
        role: "assistant",
        parts: [
          { type: "step-start" },
          {
            type: "tool-confirmMunicipality",
            toolCallId: "c1",
            state: "output-available",
            input: { ico: "00248363" },
            output: { ok: true },
          },
          { type: "text", text: "Obec je nastavená." },
        ],
      },
    ] as UIMessage[];

    const result = await toModelMessages(messages, {
      tools: chronicleTools,
      describeUploads,
    });
    const text = JSON.stringify(result);
    expect(text).not.toContain("confirmMunicipality");
    expect(text).not.toContain("tool-call");
    expect(text).toContain("Obec je nastavená.");
    expect(result.some((m) => m.role === "tool")).toBe(false);
  });

  it("keeps a web search of an earlier turn for the model", async () => {
    const messages = [
      { id: "u", role: "user", parts: [{ type: "text", text: "Co v Česku?" }] },
      {
        id: "a",
        role: "assistant",
        parts: [
          { type: "step-start" },
          {
            type: "tool-webSearch",
            toolCallId: "srvtoolu_1",
            state: "output-available",
            providerExecuted: true,
            input: { query: "události Česko 2024" },
            output: [
              {
                type: "web_search_result",
                url: "https://cs.wikipedia.org/wiki/2024",
                title: "2024",
                pageAge: null,
                encryptedContent: "x",
              },
            ],
          },
          { type: "text", text: "Česko vyhrálo MS v hokeji." },
        ],
      },
      { id: "u2", role: "user", parts: [{ type: "text", text: "Ulož to." }] },
    ] as UIMessage[];

    const result = await toModelMessages(messages, {
      tools: { ...chronicleTools, webSearch: webSearchTool },
      describeUploads,
    });
    const assistant = result.find((m) => m.role === "assistant");
    expect(assistant?.content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "tool-call",
          toolName: "webSearch",
          providerExecuted: true,
        }),
        expect.objectContaining({ type: "tool-result", toolName: "webSearch" }),
      ]),
    );
  });

  it("drops an assistant message left without content", async () => {
    const messages = [
      { id: "u", role: "user", parts: [{ type: "text", text: "Ano" }] },
      {
        id: "a",
        role: "assistant",
        parts: [
          { type: "step-start" },
          {
            type: "tool-requestLocation",
            toolCallId: "c1",
            state: "output-available",
            input: {},
            output: { error: "denied" },
          },
        ],
      },
      { id: "u2", role: "user", parts: [{ type: "text", text: "Kaliště" }] },
    ] as UIMessage[];

    const result = await toModelMessages(messages, {
      tools: chronicleTools,
      describeUploads,
    });
    expect(result.map((m) => m.role)).toEqual(["user", "user"]);
  });

  it("skips unfinished tool calls in earlier messages", async () => {
    const tools = { confirmMunicipality: tool({ inputSchema: z.object({}) }) };
    const messages = [
      {
        id: "a1",
        role: "assistant",
        parts: [
          { type: "text", text: "Je to vaše obec?" },
          {
            type: "tool-confirmMunicipality",
            toolCallId: "c1",
            state: "approval-requested",
            input: {},
            approval: { id: "ap1" },
          },
        ],
      },
      { id: "u1", role: "user", parts: [{ type: "text", text: "ano" }] },
    ] as UIMessage[];

    const result = await toModelMessages(messages, {
      tools,
      describeUploads: async () => new Map(),
    });

    expect(JSON.stringify(result)).not.toContain("c1");
    expect(JSON.stringify(result)).toContain("Je to vaše obec?");
  });
});

describe("toModelMessages with messages from other tools", () => {
  it("turns notes of what Claude Code changed into text", async () => {
    const messages = [
      {
        id: "u1",
        role: "user",
        metadata: { source: "claude-code" },
        parts: [{ type: "text", text: "Zapiš úvod." }],
      },
      {
        id: "a1",
        role: "assistant",
        metadata: { source: "claude-code" },
        parts: [
          {
            type: "data-actions",
            data: { notes: ["Zapsáno: Úvod", "Staženo: počasí"] },
          },
          { type: "text", text: "Hotovo." },
        ],
      },
    ] as UIMessage[];

    const result = await toModelMessages(messages, {
      tools: chronicleTools,
      describeUploads,
    });

    expect(result).toHaveLength(2);
    const text = JSON.stringify(result[1].content);
    expect(text).toContain("(Claude Code: Zapsáno: Úvod; Staženo: počasí)");
    expect(text).toContain("Hotovo.");
  });
});
