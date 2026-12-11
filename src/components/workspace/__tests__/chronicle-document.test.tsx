import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useState } from "react";
import type { Editor } from "@tiptap/core";
import { contentVersion } from "@/lib/content-version";
import type { WorkspaceEntry } from "../chronicle-document";
import type { GenerationState } from "../generation-state";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

const { ChronicleDocument } = await import("../chronicle-document");

const INITIAL = "# Úvod\n\nPůvodní text.";

function Harness({
  content = INITIAL,
  generation = null,
  textChangedElsewhere = 0,
}: {
  content?: string;
  generation?: GenerationState | null;
  textChangedElsewhere?: number;
}) {
  const [entry, setEntry] = useState<WorkspaceEntry>({
    id: "e1",
    title: "Kronika 2025",
    content,
    year: 2025,
    period: null,
    status: "draft",
  });
  return (
    <ChronicleDocument
      entry={entry}
      generation={generation}
      onEntryChange={(patch) => setEntry((e) => ({ ...e, ...patch }))}
      onListChanged={() => {}}
      textChangedElsewhere={textChangedElsewhere}
    />
  );
}

type Call = { url: string; method: string; body?: Record<string, unknown> };
let calls: Call[];
let respond: (call: Call) => Response;

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// jsdom has no layout; the editor measures the selection to scroll to it.
const noRects = () => [] as unknown as DOMRectList;
Range.prototype.getClientRects = noRects;
Range.prototype.getBoundingClientRect = () => new DOMRect();
Element.prototype.getClientRects = noRects;

beforeEach(() => {
  calls = [];
  respond = () => json(200, { entry: {} });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const call: Call = {
        url,
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      };
      calls.push(call);
      return respond(call);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function editor(): Editor {
  return (
    screen.getByLabelText("Text kroniky") as unknown as { editor: Editor }
  ).editor;
}

/** Replaces the whole text, as if the user had typed it. */
async function typeIntoEditor(text: string) {
  await act(async () => {
    editor().commands.setContent(text, {
      contentType: "markdown",
      emitUpdate: true,
    });
  });
}

function editorText(): string {
  return editor().getMarkdown();
}

describe("ChronicleDocument", () => {
  it("sends the version of the last saved text", async () => {
    vi.useFakeTimers();
    render(<Harness />);
    await typeIntoEditor("# Úvod\n\nNový text.");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });

    const patch = calls.find((c) => c.method === "PATCH");
    expect(patch?.body).toMatchObject({
      content: "# Úvod\n\nNový text.",
      baseVersion: contentVersion(INITIAL),
    });
  });

  it("stops autosave on a version conflict", async () => {
    vi.useFakeTimers();
    respond = (call) =>
      call.method === "PATCH"
        ? json(409, {
            error: "Kronika se mezitím změnila.",
            entry: { content: "# Úvod\n\nText z Claude Code." },
          })
        : json(200, { entry: {} });
    render(<Harness />);
    await typeIntoEditor("# Úvod\n\nMoje úprava.");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain(
      "Kronika se mezitím změnila jinde, třeba v Claude Code. Vaše úpravy zatím nejsou uložené.",
    );
    expect(
      screen.getByRole("button", { name: "Načíst novou verzi" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Zkopírovat moje úpravy" }),
    ).toBeTruthy();

    // Typing on does not try to save over the other change.
    await typeIntoEditor("# Úvod\n\nMoje úprava, ještě delší.");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(1);
    // The user's text is still there.
    expect(editorText()).toBe("# Úvod\n\nMoje úprava, ještě delší.");

    // Loading the new version shows it.
    fireEvent.click(screen.getByRole("button", { name: "Načíst novou verzi" }));
    expect(editorText()).toBe("# Úvod\n\nText z Claude Code.");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("waits for a save in flight instead of conflicting with it", async () => {
    vi.useFakeTimers();
    // A server that keeps its text and checks the version like the app does.
    let serverContent = INITIAL;
    let releaseFirst: () => void = () => {};
    respond = (call) => {
      if (call.method !== "PATCH") return json(200, { entry: {} });
      if (call.body?.baseVersion !== contentVersion(serverContent)) {
        return json(409, {
          error: "Kronika se mezitím změnila.",
          entry: { content: serverContent },
        });
      }
      serverContent = String(call.body?.content);
      return json(200, { entry: { content: serverContent } });
    };
    const fetchMock = vi.mocked(fetch);
    const respondNow = fetchMock.getMockImplementation()!;
    let first = true;
    fetchMock.mockImplementation(async (url, init) => {
      if ((init as RequestInit | undefined)?.method === "PATCH" && first) {
        first = false;
        // The first save is slow (a slow connection).
        await new Promise<void>((done) => (releaseFirst = done));
      }
      return respondNow(url, init);
    });

    render(<Harness />);
    await typeIntoEditor("# Úvod\n\nPrvní úprava.");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
    // While the autosave is on its way, the user types on and pauses.
    await typeIntoEditor("# Úvod\n\nPrvní úprava a druhá.");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
    await act(async () => {
      releaseFirst();
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(screen.queryByRole("alert")).toBeNull();
    expect(serverContent).toBe("# Úvod\n\nPrvní úprava a druhá.");
  });

  it("reloads the text on focus when nothing is unsaved", async () => {
    respond = () =>
      json(200, { entry: { content: "# Úvod\n\nText z Claude Code." } });
    render(<Harness />);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(await screen.findByText("Text z Claude Code.")).toBeTruthy();
  });

  it("keeps unsaved edits on focus", async () => {
    respond = () =>
      json(200, { entry: { content: "# Úvod\n\nText z Claude Code." } });
    render(<Harness />);
    await typeIntoEditor("# Úvod\n\nRozepsaná úprava.");
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(0);
    expect(editorText()).toBe("# Úvod\n\nRozepsaná úprava.");
  });

  it("loads the text a turn wrote while the page waited for it", async () => {
    respond = () =>
      json(200, {
        entry: { content: "# Úvod\n\nText, který Dalimil dopsal." },
      });
    const { rerender } = render(<Harness />);
    expect(calls).toHaveLength(0);

    rerender(<Harness textChangedElsewhere={1} />);
    expect(await screen.findByText("Text, který Dalimil dopsal.")).toBeTruthy();
    expect(calls).toEqual([
      { url: "/api/chronicle/entries/e1", method: "GET" },
    ]);
  });

  it("keeps unsaved edits when such a turn ends", async () => {
    respond = () =>
      json(200, {
        entry: { content: "# Úvod\n\nText, který Dalimil dopsal." },
      });
    const { rerender } = render(<Harness />);
    await typeIntoEditor("# Úvod\n\nRozepsaná úprava.");

    rerender(<Harness textChangedElsewhere={1} />);
    await act(async () => {});
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(0);
    expect(editorText()).toBe("# Úvod\n\nRozepsaná úprava.");
  });

  it("is edited in place, without an edit button", () => {
    render(<Harness />);
    expect(screen.queryByRole("button", { name: /Upravit text/ })).toBeNull();
    expect(
      screen.getByLabelText("Text kroniky").getAttribute("contenteditable"),
    ).toBe("true");
    expect(screen.getByText("Původní text.")).toBeTruthy();
  });

  it("formats the text from its toolbar", async () => {
    vi.useFakeTimers();
    render(<Harness content="Obecní záležitosti" />);
    fireEvent.click(screen.getByRole("button", { name: "Nadpis kapitoly" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
    expect(calls.find((c) => c.method === "PATCH")?.body?.content).toBe(
      "# Obecní záležitosti",
    );
  });

  it("invites the user to write in an empty chronicle", () => {
    render(<Harness content="" />);
    expect(
      screen
        .getByLabelText("Text kroniky")
        .querySelector("[data-placeholder]")
        ?.getAttribute("data-placeholder"),
    ).toBe("Začněte psát, nebo požádejte Dalimila v chatu, ať kroniku napíše.");
  });
});

describe("ChronicleDocument while Dalimil writes", () => {
  const WRITING: GenerationState = {
    chapters: ["Úvod", "Počasí"],
    totalSteps: 3,
    chapter: "Počasí",
    text: "# Počasí\n\nLeden byl",
  };
  const TEXT = "# Úvod\n\nText úvodu.\n\n# Počasí\n\n# Různé\n\nKonec.";

  it("writes the chapter right into the document", () => {
    render(<Harness content={TEXT} generation={WRITING} />);
    expect(screen.getByText("Leden byl")).toBeTruthy();
    expect(screen.getByText("Text úvodu.")).toBeTruthy();
    expect(screen.getByText("Konec.")).toBeTruthy();
    // The text cannot be edited meanwhile.
    expect(screen.queryByLabelText("Text kroniky")).toBeNull();
  });

  it("says which chapter it writes and how far it is", () => {
    render(<Harness content={TEXT} generation={WRITING} />);
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Dalimil píše kapitolu „Počasí“");
    expect(status.textContent).toContain("2 z 3");
  });

  it("says it prepares the materials before the first chapter", () => {
    render(
      <Harness
        content={TEXT}
        generation={{ chapters: [], chapter: null, text: "" }}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain(
      "Dalimil připravuje podklady",
    );
  });

  it("follows the new text until the user scrolls away", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const { rerender } = render(
      <Harness content={TEXT} generation={WRITING} />,
    );
    const more = (text: string) =>
      rerender(<Harness content={TEXT} generation={{ ...WRITING, text }} />);
    more("# Počasí\n\nLeden byl mrazivý");
    expect(scrollIntoView).toHaveBeenCalled();

    scrollIntoView.mockClear();
    fireEvent.wheel(screen.getByText("Text úvodu."));
    more("# Počasí\n\nLeden byl mrazivý a suchý");
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
