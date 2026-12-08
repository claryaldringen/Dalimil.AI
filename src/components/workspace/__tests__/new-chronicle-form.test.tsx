import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ChronicleListItem } from "@/application/use-cases/list-chronicles";
import { ChronicleListProvider } from "../chronicle-list-context";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh: vi.fn() }),
  usePathname: () => "/chronicle/new",
}));
vi.mock("next-auth/react", () => ({ signOut: vi.fn() }));

const { NewChronicleForm } = await import("../new-chronicle-form");
const { AppSidebar } = await import("../app-sidebar");

const lastYear = new Date().getFullYear() - 1;

function chronicle(year: number): ChronicleListItem {
  return {
    id: `entry-${year}`,
    title: `Kronika ${year}`,
    year,
    period: null,
    status: "draft",
    generatingStatus: null,
    updatedAt: new Date().toISOString(),
  } as ChronicleListItem;
}

function renderForm(chronicles: ChronicleListItem[] = []) {
  return render(
    <ChronicleListProvider initialChronicles={chronicles}>
      <NewChronicleForm />
    </ChronicleListProvider>,
  );
}

describe("NewChronicleForm", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    push.mockClear();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("is a page of the main panel, not a dialog", () => {
    renderForm();
    expect(
      screen.getByRole("heading", { level: 1, name: "Nová kronika" }),
    ).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.getByRole("link", { name: "Zrušit" }).getAttribute("href"),
    ).toBe("/");
  });

  it("creates the chronicle for last year and opens it", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? new Response(JSON.stringify({ entry: { id: "new-entry" } }), {
            status: 201,
          })
        : new Response(JSON.stringify({ entries: [] }), { status: 200 }),
    );
    renderForm();

    fireEvent.click(
      screen.getByRole("button", { name: `Založit kroniku ${lastYear}` }),
    );

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/chronicle/new-entry"),
    );
    const post = fetchMock.mock.calls.find(
      (call: unknown[]) =>
        (call[1] as RequestInit | undefined)?.method === "POST",
    );
    expect(post?.[0]).toBe("/api/chronicle/entries");
    expect(JSON.parse(String((post?.[1] as RequestInit).body))).toEqual({
      year: lastYear,
    });
  });

  it("opens the chronicle the user already has for that year", async () => {
    renderForm([chronicle(lastYear)]);

    expect(
      screen.getByText(`Kroniku za rok ${lastYear} už máte rozepsanou.`),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: `Otevřít kroniku ${lastYear}` }),
    );

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(`/chronicle/entry-${lastYear}`),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("AppSidebar", () => {
  afterEach(cleanup);

  it("opens a new chronicle in the main panel", () => {
    render(
      <ChronicleListProvider initialChronicles={[chronicle(lastYear)]}>
        <AppSidebar
          userName="Martin"
          userEmail="m@example.cz"
          municipalityName="Obec"
        />
      </ChronicleListProvider>,
    );
    const link = screen.getByRole("link", { name: "Nová kronika" });
    expect(link.getAttribute("href")).toBe("/chronicle/new");
    expect(link.getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
