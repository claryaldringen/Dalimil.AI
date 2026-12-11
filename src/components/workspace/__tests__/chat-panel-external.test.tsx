import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { UIMessage } from "ai";
import {
  CHAT_TOOL_LABELS,
  type ChronicleUIMessage,
} from "@/lib/chronicle-chat";
import { ChatPanel } from "../chat-panel";

const messages: ChronicleUIMessage[] = [
  {
    id: "u1",
    role: "user",
    metadata: { source: "claude-code" },
    parts: [{ type: "text", text: "Zapiš úvod podle zápisu." }],
  },
  {
    id: "a1",
    role: "assistant",
    metadata: { source: "claude-code" },
    parts: [
      { type: "data-actions", data: { notes: ["Zapsáno: Úvod"] } },
      { type: "text", text: "Úvod je zapsaný." },
    ],
  },
  {
    id: "u2",
    role: "user",
    parts: [{ type: "text", text: "Zpráva z aplikace" }],
  },
];

function renderPanel(
  initial: ChronicleUIMessage[],
  reloadMessages?: () => Promise<{ messages: UIMessage[] } | null>,
) {
  return render(
    <ChatPanel
      api="/api/chronicle/entries/e1/chat"
      initialMessages={initial as UIMessage[]}
      uploadsEnabled={false}
      toolLabels={CHAT_TOOL_LABELS}
      reloadMessages={reloadMessages}
    />,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ uploads: [] })),
  );
  Element.prototype.scrollTo = () => {};
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ChatPanel with messages from Claude Code", () => {
  it("marks a message the user wrote in Claude Code", () => {
    renderPanel(messages);
    expect(screen.getByText("z Claude Code")).toBeTruthy();
    expect(screen.getByText("Zapiš úvod podle zápisu.")).toBeTruthy();
    // A message written in the app has no caption.
    expect(screen.getAllByText(/z Claude Code/)).toHaveLength(1);
  });

  it("shows the reply of Claude Code with what it changed", () => {
    renderPanel(messages);
    expect(screen.getByText("Claude Code")).toBeTruthy();
    expect(screen.getByText("Zapsáno: Úvod")).toBeTruthy();
    expect(screen.getByText("Úvod je zapsaný.")).toBeTruthy();
  });

  it("shows what Claude Code did like a finished tool of the app", () => {
    renderPanel([
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-getSources",
            toolCallId: "c1",
            state: "output-available",
            input: {},
            output: {},
          },
        ],
      },
      {
        id: "a2",
        role: "assistant",
        metadata: { source: "claude-code" },
        parts: [{ type: "data-actions", data: { notes: ["Zapsáno: Úvod"] } }],
      },
    ]);
    const line = (text: string) =>
      screen.getByText(text).parentElement!.outerHTML.replace(text, "…");
    expect(line("Zapsáno: Úvod")).toBe(line("Přehled toho, co o roce víme"));
    expect(screen.queryByText(/✓/)).toBeNull();
  });

  it("does not ask again a prompt Claude Code is still answering", async () => {
    renderPanel(messages.slice(0, 1));
    await new Promise((r) => setTimeout(r, 50));
    const chatCalls = vi
      .mocked(fetch)
      .mock.calls.filter(([url]) => url === "/api/chronicle/entries/e1/chat");
    expect(chatCalls).toHaveLength(0);
  });

  it("loads messages written elsewhere when the window gets focus", async () => {
    const answered = messages.slice(0, 2);
    const reload = vi.fn(async () => ({
      messages: [
        ...answered,
        {
          id: "a2",
          role: "assistant",
          metadata: { source: "claude-code" },
          parts: [{ type: "text", text: "Doplnil jsem pouť." }],
        },
      ] as UIMessage[],
    }));
    renderPanel(answered, reload);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(reload).toHaveBeenCalled();
    expect(await screen.findByText("Doplnil jsem pouť.")).toBeTruthy();
  });

  it("notices a reply added to the last message", async () => {
    const withoutReply = messages
      .slice(0, 2)
      .map((m) => (m.id === "a1" ? { ...m, parts: m.parts.slice(0, 1) } : m));
    const reload = vi.fn(async () => ({
      messages: messages.slice(0, 2) as UIMessage[],
    }));
    renderPanel(withoutReply, reload);
    expect(screen.queryByText("Úvod je zapsaný.")).toBeNull();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(await screen.findByText("Úvod je zapsaný.")).toBeTruthy();
  });
});
