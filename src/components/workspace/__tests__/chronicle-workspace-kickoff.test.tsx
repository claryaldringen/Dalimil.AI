import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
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

beforeEach(() => {
  fetchMock.mockReset();
  // The chat request stays open, so nothing is resent.
  fetchMock.mockImplementation((url: string) =>
    url === "/api/chronicle/entries/e1/chat"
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

describe("ChronicleWorkspace", () => {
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
});
