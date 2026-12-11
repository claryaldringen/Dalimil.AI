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
            type: "tool-planChronicle",
            toolCallId: "t1",
            state: "output-available",
            input: {},
            output: {
              ok: true,
              extraChapters: [],
              missing: [],
              failedSources: ["Výsledky voleb (ČSÚ)"],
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
          {
            type: "text",
            text: "Navrhuji kapitoly, výsledky voleb teď chybí.",
          },
        ],
      },
    ];
    render(
      <ChatPanel
        api="/api/chat-test"
        initialMessages={messages}
        uploadsEnabled={false}
        toolLabels={{
          planChronicle: {
            running: "Promýšlím kapitoly na tento rok…",
            done: "Návrh kapitol hotový",
          },
        }}
      />,
    );
    const toggle = screen.getByRole("button", {
      name: /Návrh kapitol hotový – 2 zdroje/,
    });
    fireEvent.click(toggle);
    expect(screen.getByRole("link", { name: "Počasí (ČHMÚ)" })).toHaveAttribute(
      "href",
      "https://www.chmi.cz/",
    );
  });

  it("shows what Dalimil searched on the internet and the pages it found", () => {
    const messages: UIMessage[] = [
      {
        id: "u1",
        role: "user",
        parts: [{ type: "text", text: "Co se stalo v Česku?" }],
      },
      {
        id: "a1",
        role: "assistant",
        parts: [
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
                title: "2024 – Wikipedie",
                pageAge: null,
                encryptedContent: "x",
              },
            ],
          } as unknown as UIMessage["parts"][number],
          { type: "text", text: "Našel jsem události roku." },
        ],
      },
    ];
    render(
      <ChatPanel
        api="/api/chat-test"
        initialMessages={messages}
        uploadsEnabled={false}
        toolLabels={{
          webSearch: {
            running: "Hledám na internetu…",
            done: "Hledáno na internetu",
          },
        }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: /Hledáno na internetu: „události Česko 2024“/,
      }),
    );
    expect(
      screen.getByRole("link", { name: "2024 – Wikipedie" }),
    ).toHaveAttribute("href", "https://cs.wikipedia.org/wiki/2024");
  });

  it("names the site of a page Dalimil read", () => {
    const messages: UIMessage[] = [
      {
        id: "u1",
        role: "user",
        parts: [{ type: "text", text: "Co povodně?" }],
      },
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-webFetch",
            toolCallId: "srvtoolu_2",
            state: "output-available",
            providerExecuted: true,
            input: { url: "https://www.irozhlas.cz/zpravy/povodne" },
            output: {
              type: "web_fetch_result",
              url: "https://www.irozhlas.cz/zpravy/povodne",
              retrievedAt: null,
              content: {
                type: "document",
                title: "Povodně 2024",
                source: { type: "text", mediaType: "text/plain", data: "…" },
              },
            },
          } as unknown as UIMessage["parts"][number],
          { type: "text", text: "Podle iROZhlasu…" },
        ],
      },
    ];
    render(
      <ChatPanel
        api="/api/chat-test"
        initialMessages={messages}
        uploadsEnabled={false}
        toolLabels={{
          webFetch: { running: "Čtu stránku…", done: "Přečtena stránka" },
        }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: /Přečtena stránka: www\.irozhlas\.cz/,
      }),
    );
    expect(screen.getByRole("link", { name: "Povodně 2024" })).toHaveAttribute(
      "href",
      "https://www.irozhlas.cz/zpravy/povodne",
    );
  });
});
