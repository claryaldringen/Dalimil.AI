import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { UIMessage } from "ai";
import { ChatPanel } from "../chat-panel";

const input = {
  question: "Pro kterou obec kroniku píšeme?",
  options: [
    { id: "m1", label: "Testovací obec" },
    { id: "m2", label: "Kaliště" },
    { id: "other", label: "Jiná obec" },
  ],
};

function assistantWithChoice(part: Record<string, unknown>): UIMessage {
  return {
    id: "a1",
    role: "assistant",
    parts: [
      { type: "step-start" },
      { type: "text", text: "Nejdřív obec." },
      {
        type: "tool-offerChoices",
        toolCallId: "call-1",
        input,
        ...part,
      } as unknown as UIMessage["parts"][number],
    ],
  };
}

const userText = (id: string, text: string): UIMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});

function renderPanel(messages: UIMessage[]) {
  return render(
    <ChatPanel
      api="/api/chat-test"
      initialMessages={messages}
      uploadsEnabled={false}
      toolLabels={{}}
    />,
  );
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  // The chat request stays open: an empty answer would make the client send
  // the same complete step again and again.
  fetchMock.mockImplementation((url: string) =>
    url === "/api/chat-test"
      ? new Promise<Response>(() => {})
      : Promise.resolve(Response.json({ uploads: [] })),
  );
  vi.stubGlobal("fetch", fetchMock);
  Element.prototype.scrollTo = () => {};
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("choice card", () => {
  it("shows one button per option and answers with the chosen id", async () => {
    renderPanel([
      userText("u1", "Chci novou kroniku."),
      assistantWithChoice({ state: "input-available" }),
    ]);
    expect(screen.getByText("Pro kterou obec kroniku píšeme?")).toBeTruthy();
    for (const label of ["Testovací obec", "Kaliště", "Jiná obec"]) {
      expect(screen.getByRole("button", { name: label })).toBeTruthy();
    }

    fireEvent.click(screen.getByRole("button", { name: "Kaliště" }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        ([url]) => url === "/api/chat-test",
      );
      expect(post).toBeTruthy();
    });
    const post = fetchMock.mock.calls.find(
      ([url]) => url === "/api/chat-test",
    )!;
    const body = JSON.parse(String((post[1] as RequestInit).body));
    const part = body.message.parts.find(
      (p: { type: string }) => p.type === "tool-offerChoices",
    );
    expect(part).toMatchObject({
      state: "output-available",
      output: { chosen: "m2" },
    });
  });

  it("shows the chosen option after the answer", () => {
    renderPanel([
      userText("u1", "Chci novou kroniku."),
      assistantWithChoice({
        state: "output-available",
        output: { chosen: "m2" },
      }),
      {
        id: "a2",
        role: "assistant",
        parts: [{ type: "text", text: "Dobře, Kaliště." }],
      },
    ]);
    expect(screen.queryAllByRole("button", { name: "Kaliště" })).toHaveLength(
      0,
    );
    expect(screen.getByText("Kaliště")).toBeTruthy();
    expect(screen.queryByText("Testovací obec")).toBeNull();
  });

  it("leaves an abandoned card unanswered when the user typed instead", () => {
    renderPanel([
      userText("u1", "Chci novou kroniku."),
      assistantWithChoice({ state: "input-available" }),
      userText("u2", "Píšu za Kaliště."),
    ]);
    expect(screen.getByText("Bez odpovědi")).toBeTruthy();
    for (const label of ["Testovací obec", "Kaliště", "Jiná obec"]) {
      expect(screen.queryByRole("button", { name: label })).toBeNull();
    }
  });
});
