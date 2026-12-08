import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { UIMessage } from "ai";
import { ChatPanel } from "../chat-panel";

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

describe("ChatPanel activity", () => {
  it("shows the sources of a finished tool in one line that expands", () => {
    const messages: UIMessage[] = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Začněte" }] },
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-fetchPublicData",
            toolCallId: "t1",
            state: "output-available",
            input: {},
            output: {
              ok: true,
              results: [],
              activity: [
                {
                  label: "Počasí (ČHMÚ)",
                  href: "https://www.chmi.cz/",
                  state: "done",
                  note: "12 položek",
                },
                {
                  label: "Výsledky voleb (ČSÚ)",
                  href: "https://www.volby.cz/",
                  state: "failed",
                  note: "Služba neodpovídá.",
                },
              ],
            },
          } as unknown as UIMessage["parts"][number],
          { type: "text", text: "Mám počasí, volby se nepovedly." },
        ],
      },
    ];
    render(
      <ChatPanel
        api="/api/chat-test"
        initialMessages={messages}
        uploadsEnabled={false}
        toolLabels={{
          fetchPublicData: {
            running: "Stahuji veřejná data…",
            done: "Veřejná data stažena",
          },
        }}
      />,
    );
    const toggle = screen.getByRole("button", {
      name: /Veřejná data stažena – 2 zdroje/,
    });
    fireEvent.click(toggle);
    expect(screen.getByRole("link", { name: "Počasí (ČHMÚ)" })).toHaveAttribute(
      "href",
      "https://www.chmi.cz/",
    );
  });
});
