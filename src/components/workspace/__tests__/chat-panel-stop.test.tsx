import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { UIMessage } from "ai";
import { ChatPanel } from "../chat-panel";

const API = "/api/chat-test";

/** Dalimil's answer, still being written; ends as fetch does when aborted. */
function openStream(signal?: AbortSignal | null): Response {
  const encoder = new TextEncoder();
  const chunks = [
    { type: "start", messageId: "a1" },
    { type: "start-step" },
    { type: "text-start", id: "x1" },
    { type: "text-delta", id: "x1", delta: "Píšu odpověď" },
  ];
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`),
        );
      }
      signal?.addEventListener("abort", () =>
        controller.error(new DOMException("Aborted", "AbortError")),
      );
    },
  });
  return new Response(body, {
    headers: {
      "content-type": "text/event-stream",
      "x-vercel-ai-ui-message-stream": "v1",
    },
  });
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === API) return openStream(init?.signal);
      if (url === `${API}/stop`) return new Response(null, { status: 204 });
      return Response.json({ uploads: [] });
    }),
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

describe("ChatPanel's Stop button", () => {
  it("stops Dalimil on the server, where his turn runs on without the page", async () => {
    render(
      <ChatPanel
        api={API}
        initialMessages={unanswered}
        uploadsEnabled={false}
        toolLabels={{}}
      />,
    );
    expect(await screen.findByText("Píšu odpověď")).toBeTruthy();

    await act(async () => {
      screen.getByRole("button", { name: "Zastavit" }).click();
    });

    expect(fetch).toHaveBeenCalledWith(`${API}/stop`, { method: "POST" });
    // …and the page stops reading his answer.
    expect(await screen.findByRole("button", { name: "Odeslat" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Zastavit" })).toBeNull();
  });

  it("names the message when its turn may not have begun yet", async () => {
    // The message is still on its way: no answer has started.
    vi.mocked(fetch).mockImplementation(
      async (url: string | URL | Request, init?: RequestInit) => {
        if (url === `${API}/stop`) return new Response(null, { status: 204 });
        if (url !== API) return Response.json({ uploads: [] });
        return new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          ),
        );
      },
    );
    render(
      <ChatPanel
        api={API}
        initialMessages={unanswered}
        uploadsEnabled={false}
        toolLabels={{}}
      />,
    );

    const stop = await screen.findByRole("button", { name: "Zastavit" });
    await act(async () => stop.click());

    expect(fetch).toHaveBeenCalledWith(`${API}/stop`, {
      method: "POST",
      body: JSON.stringify({ messageId: "u1" }),
    });
  });
});
