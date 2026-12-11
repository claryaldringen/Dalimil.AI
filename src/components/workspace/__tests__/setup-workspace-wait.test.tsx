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
const posts = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([url, init]) => url === API && init?.method === "POST");

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  push.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === API && !init?.method) return Response.json(stored);
      if (url === API) throw new Error("unexpected chat request");
      return Response.json({ uploads: [] });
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
});
