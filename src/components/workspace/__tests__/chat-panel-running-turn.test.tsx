import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { UIMessage } from "ai";
import { CHAT_TOOL_LABELS } from "@/lib/chronicle-chat";
import { ChatPanel, TURN_POLL_MS } from "../chat-panel";

const API = "/api/chronicle/entries/e1/chat";

const question: UIMessage = {
  id: "u1",
  role: "user",
  parts: [{ type: "text", text: "Projdi dokumenty z webu." }],
};
const reply: UIMessage = {
  id: "a1",
  role: "assistant",
  parts: [{ type: "text", text: "Přečetl jsem deset dokumentů." }],
};

type Reload = () => Promise<{
  messages: UIMessage[];
  turnRunning?: boolean;
} | null>;

function renderPanel(turnRunning: boolean, reloadMessages: Reload) {
  return render(
    <ChatPanel
      api={API}
      initialMessages={[question]}
      turnRunning={turnRunning}
      uploadsEnabled={false}
      toolLabels={CHAT_TOOL_LABELS}
      reloadMessages={reloadMessages}
    />,
  );
}

const chatPosts = () =>
  vi.mocked(fetch).mock.calls.filter(([url]) => url === API);

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ uploads: [] })),
  );
  Element.prototype.scrollTo = () => {};
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("ChatPanel opened while Dalimil is still answering", () => {
  it("waits for the reply instead of asking again", async () => {
    const reload = vi
      .fn<Reload>()
      .mockResolvedValueOnce({ messages: [question], turnRunning: true })
      .mockResolvedValue({ messages: [question, reply], turnRunning: false });
    renderPanel(true, reload);

    expect(screen.getByText("Dalimil ještě dokončuje odpověď…")).toBeTruthy();
    // Nothing can be sent meanwhile; the turn can be stopped.
    expect(screen.queryByLabelText("Odeslat")).toBeNull();
    expect(screen.getByLabelText("Zastavit")).toBeTruthy();

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(screen.queryByText("Přečetl jsem deset dokumentů.")).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(screen.getByText("Přečetl jsem deset dokumentů.")).toBeTruthy();
    expect(screen.queryByText("Dalimil ještě dokončuje odpověď…")).toBeNull();
    expect(chatPosts()).toHaveLength(0);
  });

  it("asks again when the turn ended without a stored reply", async () => {
    const reload = vi
      .fn<Reload>()
      .mockResolvedValue({ messages: [question], turnRunning: false });
    renderPanel(true, reload);

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(chatPosts()).toHaveLength(1);
  });

  it("asks again at once when no turn is running", async () => {
    renderPanel(false, vi.fn<Reload>());
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(chatPosts()).toHaveLength(1);
    expect(screen.queryByText("Dalimil ještě dokončuje odpověď…")).toBeNull();
  });

  it("does not ask again a message whose turn the user stopped", async () => {
    render(
      <ChatPanel
        api={API}
        initialMessages={[{ ...question, metadata: { stopped: true } }]}
        uploadsEnabled={false}
        toolLabels={CHAT_TOOL_LABELS}
        reloadMessages={vi.fn<Reload>()}
      />,
    );
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(chatPosts()).toHaveLength(0);
    expect(screen.getByText("Projdi dokumenty z webu.")).toBeTruthy();
  });
});

describe("ChatPanel with a reply that stopped after a step", () => {
  const stopped: UIMessage = {
    id: "a1",
    role: "assistant",
    parts: [
      { type: "step-start" },
      { type: "text", text: "Prohledám podklady.", state: "done" },
      {
        type: "tool-searchMaterials",
        toolCallId: "s1",
        state: "output-available",
        input: { query: "revitalizace" },
        output: { ok: true, total: 0, hits: [] },
      } as UIMessage["parts"][number],
    ],
  };

  it("offers to let Dalimil finish it", async () => {
    render(
      <ChatPanel
        api={API}
        initialMessages={[question, stopped]}
        uploadsEnabled={false}
        toolLabels={CHAT_TOOL_LABELS}
      />,
    );
    expect(screen.getByText("Dalimil odpověď nedokončil.")).toBeTruthy();
    expect(chatPosts()).toHaveLength(0);

    await act(async () => {
      screen.getByRole("button", { name: "Pokračovat" }).click();
    });
    expect(chatPosts()).toHaveLength(1);
    expect(String(chatPosts()[0][1]?.body)).toContain("Pokračuj.");
  });
});
