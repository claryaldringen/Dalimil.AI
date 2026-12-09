import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { UIMessage } from "ai";
import { ChatPanel } from "../chat-panel";

/**
 * A chat response that sends `chunks` and then stays open, as while the
 * model works on its next step.
 */
function openStream(chunks: object[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`),
        );
      }
    },
  });
  return new Response(body, {
    headers: {
      "content-type": "text/event-stream",
      "x-vercel-ai-ui-message-stream": "v1",
    },
  });
}

let chatChunks: object[] = [];

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url === "/api/chat-test"
        ? openStream(chatChunks)
        : Response.json({ uploads: [] }),
    ),
  );
  Element.prototype.scrollTo = () => {};
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const unanswered: UIMessage[] = [
  { id: "u1", role: "user", parts: [{ type: "text", text: "Začněte" }] },
];

function renderPanel() {
  return render(
    <ChatPanel
      api="/api/chat-test"
      initialMessages={unanswered}
      uploadsEnabled={false}
      toolLabels={{
        setWebsite: { running: "Ukládám web…", done: "Web uložen" },
      }}
    />,
  );
}

const started = [
  { type: "start", messageId: "a1" },
  { type: "start-step" },
  { type: "text-start", id: "x1" },
  { type: "text-delta", id: "x1", delta: "Uložím web obce." },
  { type: "text-end", id: "x1" },
  {
    type: "tool-input-available",
    toolCallId: "t1",
    toolName: "setWebsite",
    input: { url: "https://www.obec.cz/" },
  },
];

describe("ChatPanel while Dalimil works", () => {
  it("shows that Dalimil thinks between two steps of his reply", async () => {
    chatChunks = [
      ...started,
      { type: "tool-output-available", toolCallId: "t1", output: { ok: true } },
      { type: "finish-step" },
    ];
    renderPanel();
    expect(await screen.findByText("Web uložen")).toBeTruthy();
    expect(screen.getByText("Přemýšlím…")).toBeTruthy();
  });

  it("lets a running step speak for itself", async () => {
    chatChunks = started;
    renderPanel();
    expect(await screen.findByText("Ukládám web…")).toBeTruthy();
    expect(screen.queryByText("Přemýšlím…")).toBeNull();
  });

  it("does not add the sign to text being written", async () => {
    chatChunks = [
      { type: "start", messageId: "a1" },
      { type: "start-step" },
      { type: "text-start", id: "x1" },
      { type: "text-delta", id: "x1", delta: "Píšu odpověď" },
    ];
    renderPanel();
    expect(await screen.findByText("Píšu odpověď")).toBeTruthy();
    expect(screen.queryByText("Přemýšlím…")).toBeNull();
  });
});
