import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { UIMessage } from "ai";
import { TURN_POLL_MS } from "../chat-panel";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("../chronicle-list-context", () => ({
  useChronicleList: () => ({ refresh: async () => {} }),
}));
vi.mock("../municipality-card", () => ({ MunicipalityCard: () => null }));
vi.mock("../app-sidebar", () => ({ SidebarToggle: () => null }));

const { SetupWorkspace } = await import("../setup-workspace");

const API = "/api/setup/chat";
const question: UIMessage = {
  id: "u1",
  role: "user",
  parts: [{ type: "text", text: "Kronika Kaliště za rok 2025" }],
};

/** What GET /api/setup/chat answers. */
let stored: Record<string, unknown> = {};
/** What POST /api/setup/chat answers, one per request. */
let chatAnswers: ((signal?: AbortSignal) => Response)[] = [];
const posts = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([url, init]) => url === API && init?.method === "POST");

/**
 * Dalimil founds the chronicle, then the answer breaks off (`error`) or goes
 * on until the page stops reading it.
 */
function foundingAnswer(end: "error" | "open", signal?: AbortSignal) {
  const encoder = new TextEncoder();
  const send = (controller: ReadableStreamDefaultController, chunk: unknown) =>
    controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
  return new Response(
    new ReadableStream({
      start(controller) {
        send(controller, { type: "start", messageId: "a1" });
        send(controller, {
          type: "data-setup",
          data: { kind: "chronicle-created", entryId: "e1" },
        });
        if (end === "error") {
          send(controller, {
            type: "error",
            errorText: "Omlouvám se, něco se pokazilo.",
          });
          controller.close();
        } else {
          signal?.addEventListener("abort", () =>
            controller.error(new DOMException("Aborted", "AbortError")),
          );
        }
      },
    }),
    {
      headers: {
        "content-type": "text/event-stream",
        "x-vercel-ai-ui-message-stream": "v1",
      },
    },
  );
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  push.mockClear();
  chatAnswers = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === API && !init?.method) return Response.json(stored);
      if (url === API) {
        const next = chatAnswers.shift();
        if (!next) throw new Error("unexpected chat request");
        return next(init?.signal ?? undefined);
      }
      return new Response(null, { status: 204 });
    }),
  );
  Element.prototype.scrollTo = () => {};
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("SetupWorkspace opened while Dalimil is answering", () => {
  it("waits for his reply instead of asking again", async () => {
    stored = {
      messages: [
        question,
        {
          id: "a1",
          role: "assistant",
          parts: [{ type: "text", text: "Kterou obec myslíte?" }],
        },
      ],
      turnRunning: false,
      movedTo: null,
    };
    render(
      <SetupWorkspace
        initialMessages={[question]}
        initialMunicipality={null}
        turnRunning
      />,
    );
    expect(screen.getByText("Dalimil ještě dokončuje odpověď…")).toBeTruthy();

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(screen.getByText("Kterou obec myslíte?")).toBeTruthy();
    expect(posts()).toHaveLength(0);
  });

  it("goes to the chronicle the turn founded", async () => {
    stored = {
      messages: [],
      turnRunning: false,
      movedTo: { entryId: "e1", messageId: "u1" },
    };
    render(
      <SetupWorkspace
        initialMessages={[question]}
        initialMunicipality={null}
        turnRunning
      />,
    );

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(push).toHaveBeenCalledWith("/chronicle/e1");
    expect(posts()).toHaveLength(0);
  });

  it("goes to the chronicle founded by a turn that continues his reply", async () => {
    // The user approved founding the chronicle: the turn answers Dalimil's
    // own message, the last one stored.
    const approval: UIMessage = {
      id: "a1",
      role: "assistant",
      parts: [{ type: "text", text: "Založím kroniku Kaliště za rok 2025." }],
    };
    stored = {
      messages: [],
      turnRunning: false,
      movedTo: { entryId: "e1", messageId: "a1" },
    };
    render(
      <SetupWorkspace
        initialMessages={[question, approval]}
        initialMunicipality={null}
        turnRunning
      />,
    );
    expect(screen.getByText("Dalimil ještě dokončuje odpověď…")).toBeTruthy();

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(push).toHaveBeenCalledWith("/chronicle/e1");
  });
});

describe("SetupWorkspace when the founding turn does not finish in the page", () => {
  it("does not leave before the conversation has moved when the answer breaks", async () => {
    stored = { messages: [question], turnRunning: false, movedTo: null };
    chatAnswers = [(signal) => foundingAnswer("error", signal)];
    render(
      <SetupWorkspace
        initialMessages={[question]}
        initialMunicipality={null}
      />,
    );

    const retry = await screen.findByRole("button", { name: "Zkusit znovu" });
    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(push).not.toHaveBeenCalled();

    // Moved meanwhile: "Zkusit znovu" follows it instead of asking again.
    stored = {
      messages: [],
      turnRunning: false,
      movedTo: { entryId: "e1", messageId: "u1" },
    };
    await act(async () => retry.click());
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/chronicle/e1"));
    expect(posts()).toHaveLength(1);
  });

  it("follows the move after a server error without Zkusit znovu", async () => {
    // The answer broke off after the chronicle was founded; the turn is
    // still saving on the server.
    stored = { messages: [question], turnRunning: true, movedTo: null };
    chatAnswers = [(signal) => foundingAnswer("error", signal)];
    render(
      <SetupWorkspace
        initialMessages={[question]}
        initialMunicipality={null}
      />,
    );
    expect(
      await screen.findByRole("button", { name: "Zkusit znovu" }),
    ).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(push).not.toHaveBeenCalled();

    stored = {
      messages: [],
      turnRunning: false,
      movedTo: { entryId: "e1", messageId: "u1" },
    };
    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/chronicle/e1"));
    expect(posts()).toHaveLength(1);
  });

  it("goes to the founded chronicle once the stopped turn has moved the conversation", async () => {
    stored = { messages: [question], turnRunning: true, movedTo: null };
    chatAnswers = [(signal) => foundingAnswer("open", signal)];
    render(
      <SetupWorkspace
        initialMessages={[question]}
        initialMunicipality={null}
      />,
    );

    const stop = await screen.findByRole("button", { name: "Zastavit" });
    await act(async () => stop.click());
    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(push).not.toHaveBeenCalled();

    stored = {
      messages: [],
      turnRunning: false,
      movedTo: { entryId: "e1", messageId: "u1" },
    };
    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(push).toHaveBeenCalledWith("/chronicle/e1");
    expect(posts()).toHaveLength(1);
  });
});
