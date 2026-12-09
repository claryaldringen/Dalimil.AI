import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ChronicleUIMessage } from "@/lib/chronicle-chat";

vi.mock("../chronicle-list-context", () => ({
  useChronicleList: () => ({ refresh: async () => {} }),
}));
vi.mock("../chronicle-document", () => ({
  ChronicleDocument: () => null,
}));
vi.mock("../app-sidebar", () => ({ SidebarToggle: () => null }));

const { ChronicleWorkspace } = await import("../chronicle-workspace");

const entry = {
  id: "e1",
  year: 2025,
  period: null,
  status: "draft",
  content: "",
  municipalityId: "m1",
} as unknown as Parameters<typeof ChronicleWorkspace>[0]["initialEntry"];

const movedIn: ChronicleUIMessage[] = [
  { id: "u1", role: "user", parts: [{ type: "text", text: "Rok 2025" }] },
  {
    id: "a1",
    role: "assistant",
    parts: [
      {
        type: "tool-createChronicle",
        toolCallId: "t1",
        state: "output-available",
        input: { year: 2025 },
        output: { ok: true, entryId: "e1", year: 2025 },
      } as unknown as ChronicleUIMessage["parts"][number],
      { type: "text", text: "Kronika je založená." },
    ],
  },
];

const fetchMock = vi.fn();
const chatBodies = () =>
  fetchMock.mock.calls
    .filter(([url]) => url === "/api/chronicle/entries/e1/chat")
    .map(([, init]) => JSON.parse((init as RequestInit).body as string));

let websiteStatus = "running";

beforeEach(() => {
  fetchMock.mockReset();
  websiteStatus = "running";
  // The chat request stays open, so nothing is resent.
  fetchMock.mockImplementation((url: string) =>
    url === "/api/chronicle/entries/e1/chat"
      ? new Promise<Response>(() => {})
      : url === "/api/chronicle/entries/e1/website"
        ? Promise.resolve(Response.json({ status: websiteStatus, pages: 40 }))
        : Promise.resolve(Response.json({ uploads: [] })),
  );
  vi.stubGlobal("fetch", fetchMock);
  Element.prototype.scrollTo = () => {};
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ChronicleWorkspace", () => {
  it("hides the chronicle while nothing is written in it", () => {
    render(
      <ChronicleWorkspace initialEntry={entry} initialMessages={movedIn} />,
    );
    expect(screen.queryByRole("region", { name: "Text kroniky" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Kronika" })).toBeNull();
  });

  it("shows the chronicle once something is written in it", () => {
    render(
      <ChronicleWorkspace
        initialEntry={{ ...entry, content: "## Úvod\n\nObec Račice…" }}
        initialMessages={movedIn}
      />,
    );
    expect(screen.getByRole("region", { name: "Text kroniky" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Kronika" })).toBeTruthy();
  });

  it("shows the steps of the new-chronicle conversation with their own labels", async () => {
    const { findByText } = render(
      <ChronicleWorkspace initialEntry={entry} initialMessages={movedIn} />,
    );
    expect(await findByText("Kronika založena")).toBeTruthy();
  });

  it("starts the chronicle conversation on its own after it was created", async () => {
    render(
      <ChronicleWorkspace initialEntry={entry} initialMessages={movedIn} />,
    );
    await waitFor(() => expect(chatBodies()).toHaveLength(1));
    const sent = chatBodies()[0].message;
    expect(sent.parts).toEqual([
      { type: "data-trigger", data: { kind: "chronicle-created" } },
    ]);
  });

  it("does not start a conversation that goes on", async () => {
    render(
      <ChronicleWorkspace
        initialEntry={entry}
        initialMessages={[
          ...movedIn,
          { id: "u2", role: "user", parts: [{ type: "text", text: "Díky" }] },
          {
            id: "a2",
            role: "assistant",
            parts: [{ type: "text", text: "Rádo se stalo." }],
          },
        ]}
      />,
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(chatBodies()).toHaveLength(0);
  });

  it("asks again for the reply that never came", async () => {
    render(
      <ChronicleWorkspace
        initialEntry={entry}
        initialMessages={[
          ...movedIn,
          { id: "u2", role: "user", parts: [{ type: "text", text: "Díky" }] },
        ]}
      />,
    );
    await waitFor(() => expect(chatBodies()).toHaveLength(1));
    expect(chatBodies()[0].message.id).toBe("u2");
  });

  it("tells Dalimil when the website has been read", async () => {
    websiteStatus = "completed";
    render(
      <ChronicleWorkspace
        initialEntry={entry}
        initialMessages={[
          {
            id: "u2",
            role: "user",
            parts: [{ type: "text", text: "Začněte" }],
          },
          {
            id: "a2",
            role: "assistant",
            parts: [
              {
                type: "tool-readWebsite",
                toolCallId: "w1",
                state: "output-available",
                input: {},
                output: { ok: true, finished: false, pages: 12 },
              } as unknown as ChronicleUIMessage["parts"][number],
              { type: "text", text: "Web se ještě čte." },
            ],
          },
        ]}
      />,
    );
    await waitFor(() => expect(chatBodies()).toHaveLength(1));
    expect(chatBodies()[0].message.parts).toEqual([
      { type: "data-trigger", data: { kind: "website-read" } },
    ]);
  });

  it("does not interrupt a question waiting for the user's answer when the website has been read", async () => {
    websiteStatus = "completed";
    render(
      <ChronicleWorkspace
        initialEntry={entry}
        initialMessages={[
          {
            id: "a2",
            role: "assistant",
            parts: [
              {
                type: "tool-readWebsite",
                toolCallId: "w1",
                state: "output-available",
                input: {},
                output: { ok: true, finished: false, pages: 12 },
              } as unknown as ChronicleUIMessage["parts"][number],
              { type: "text", text: "Máte starší kroniku obce?" },
              {
                type: "tool-offerChoices",
                toolCallId: "c1",
                state: "input-available",
                input: {
                  options: [
                    { id: "yes", label: "Ano, nahraji ji" },
                    { id: "no", label: "Nemám" },
                  ],
                },
              } as unknown as ChronicleUIMessage["parts"][number],
            ],
          },
        ]}
      />,
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(chatBodies()).toHaveLength(0);

    fireEvent.click(await screen.findByRole("button", { name: "Nemám" }));
    await waitFor(() => expect(chatBodies()).toHaveLength(1));
    expect(JSON.stringify(chatBodies()[0].message.parts)).toContain(
      '"chosen":"no"',
    );
  });

  it("does not tell Dalimil while the website is still being read", async () => {
    render(
      <ChronicleWorkspace
        initialEntry={entry}
        initialMessages={[
          {
            id: "a2",
            role: "assistant",
            parts: [
              {
                type: "tool-readWebsite",
                toolCallId: "w1",
                state: "output-available",
                input: {},
                output: { ok: true, finished: false, pages: 12 },
              } as unknown as ChronicleUIMessage["parts"][number],
            ],
          },
        ]}
      />,
    );
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url]) => url === "/api/chronicle/entries/e1/website",
        ),
      ).toBe(true),
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(chatBodies()).toHaveLength(0);
  });
});
