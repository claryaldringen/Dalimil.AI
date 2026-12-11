import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import type { ChronicleUIMessage } from "@/lib/chronicle-chat";
import { TURN_POLL_MS } from "../chat-panel";

/** What the chronicle column was told, render by render. */
const documentProps: { textChangedElsewhere?: number }[] = [];
vi.mock("../chronicle-list-context", () => ({
  useChronicleList: () => ({ refresh: async () => {} }),
}));
vi.mock("../chronicle-document", () => ({
  ChronicleDocument: (props: { textChangedElsewhere?: number }) => {
    documentProps.push(props);
    return null;
  },
}));
vi.mock("../app-sidebar", () => ({ SidebarToggle: () => null }));

const { ChronicleWorkspace } = await import("../chronicle-workspace");

const entry = {
  id: "e1",
  year: 2025,
  period: null,
  status: "draft",
  content: "## Úvod\n\nText z doby, kdy se stránka otevřela.",
  municipalityId: "m1",
} as unknown as Parameters<typeof ChronicleWorkspace>[0]["initialEntry"];

const question: ChronicleUIMessage = {
  id: "u1",
  role: "user",
  parts: [{ type: "text", text: "Napiš úvod." }],
};
const reply: ChronicleUIMessage = {
  id: "a1",
  role: "assistant",
  parts: [{ type: "text", text: "Úvod je napsaný." }],
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  documentProps.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url === "/api/chronicle/entries/e1/chat"
        ? Response.json({ messages: [question, reply], turnRunning: false })
        : Response.json({ uploads: [] }),
    ),
  );
  Element.prototype.scrollTo = () => {};
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("ChronicleWorkspace opened while Dalimil writes", () => {
  it("has the chronicle text loaded again once his turn has ended", async () => {
    render(
      <ChronicleWorkspace
        initialEntry={entry}
        initialMessages={[question]}
        turnRunning
      />,
    );
    expect(documentProps.at(-1)?.textChangedElsewhere ?? 0).toBe(0);

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    // The turn's text changes never reached this page.
    expect(documentProps.at(-1)?.textChangedElsewhere).toBe(1);
  });
});
