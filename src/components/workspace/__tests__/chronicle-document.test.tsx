import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useState } from "react";
import { contentVersion } from "@/lib/content-version";
import type { WorkspaceEntry } from "../chronicle-document";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

const { ChronicleDocument } = await import("../chronicle-document");

const INITIAL = "# Úvod\n\nPůvodní text.";

function Harness({ content = INITIAL }: { content?: string }) {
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
      generation={null}
      onEntryChange={(patch) => setEntry((e) => ({ ...e, ...patch }))}
      onListChanged={() => {}}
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

async function typeIntoEditor(text: string) {
  fireEvent.click(screen.getByRole("button", { name: /Upravit text/ }));
  fireEvent.change(screen.getByLabelText("Text kroniky"), {
    target: { value: text },
  });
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
    fireEvent.change(screen.getByLabelText("Text kroniky"), {
      target: { value: "# Úvod\n\nMoje úprava, ještě delší." },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(1);
    // The user's text is still there.
    expect(
      (screen.getByLabelText("Text kroniky") as HTMLTextAreaElement).value,
    ).toBe("# Úvod\n\nMoje úprava, ještě delší.");

    // Loading the new version shows it.
    fireEvent.click(screen.getByRole("button", { name: "Načíst novou verzi" }));
    expect(
      (screen.getByLabelText("Text kroniky") as HTMLTextAreaElement).value,
    ).toBe("# Úvod\n\nText z Claude Code.");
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
    fireEvent.change(screen.getByLabelText("Text kroniky"), {
      target: { value: "# Úvod\n\nPrvní úprava a druhá." },
    });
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
    expect(
      (screen.getByLabelText("Text kroniky") as HTMLTextAreaElement).value,
    ).toBe("# Úvod\n\nRozepsaná úprava.");
  });
});
