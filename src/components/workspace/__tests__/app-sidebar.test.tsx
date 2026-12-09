import { describe, it, expect, vi, afterEach } from "vitest";
import { waitFor } from "@testing-library/react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ChronicleListItem } from "@/application/use-cases/list-chronicles";
import type { MunicipalityListItem } from "@/application/use-cases/list-municipalities";
import type { NewChronicleDraftItem } from "@/application/use-cases/new-chronicle-draft";
import { ChronicleListProvider } from "../chronicle-list-context";

let pathname = "/";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => pathname,
}));
vi.mock("next-auth/react", () => ({ signOut: vi.fn() }));

const { AppSidebar } = await import("../app-sidebar");

const MUNICIPALITIES: MunicipalityListItem[] = [
  { id: "m2", name: "Kaliště", district: "Pelhřimov" },
  { id: "m1", name: "Testovací obec", district: null },
];

function chronicle(
  id: string,
  year: number,
  municipalityId: string,
  updatedAt: string,
): ChronicleListItem {
  return {
    id,
    title: `Kronika ${year}`,
    year,
    period: null,
    status: "draft",
    generatingStatus: null,
    updatedAt,
    municipalityId,
    municipalityName: municipalityId === "m1" ? "Testovací obec" : "Kaliště",
  };
}

function renderSidebar(
  chronicles: ChronicleListItem[],
  municipalities: MunicipalityListItem[] = MUNICIPALITIES,
  draft: NewChronicleDraftItem | null = null,
) {
  return render(
    <ChronicleListProvider
      initialChronicles={chronicles}
      initialMunicipalities={municipalities}
      initialDraft={draft}
    >
      <AppSidebar userName="Martin" userEmail="martin@example.cz" />
    </ChronicleListProvider>,
  );
}

const chronicleLinks = () =>
  within(screen.getByRole("list", { name: "Kroniky" })).getAllByRole("link");

describe("AppSidebar", () => {
  afterEach(() => {
    cleanup();
    pathname = "/";
    vi.unstubAllGlobals();
  });

  it("lists the new chronicle being set up first, without a name", () => {
    renderSidebar(
      [chronicle("a", 2024, "m1", "2026-12-01T10:00:00Z")],
      MUNICIPALITIES,
      { municipalityName: null },
    );
    const first = chronicleLinks()[0];
    expect(first.getAttribute("href")).toBe("/new");
    expect(first.textContent).toContain("Nová kronika");
    expect(first.textContent).toContain("Rozpracovaná");
  });

  it("names the municipality of the new chronicle once it is settled", () => {
    renderSidebar([], MUNICIPALITIES, { municipalityName: "Obec Račice" });
    expect(chronicleLinks()[0].textContent).toContain("Obec Račice");
  });

  it("lists the new chronicle as soon as the user opens it", () => {
    pathname = "/new";
    renderSidebar([chronicle("a", 2024, "m1", "2026-12-01T10:00:00Z")]);
    const first = chronicleLinks()[0];
    expect(first.getAttribute("href")).toBe("/new");
    expect(first.getAttribute("aria-current")).toBe("page");
  });

  it("deletes a chronicle after asking in place", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      Response.json(
        url === "/api/chronicle/entries"
          ? { entries: [] }
          : url === "/api/municipalities"
            ? { municipalities: MUNICIPALITIES }
            : url === "/api/setup/draft"
              ? { draft: null }
              : { ok: true },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderSidebar([chronicle("a", 2024, "m2", "2026-12-01T10:00:00Z")]);

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Možnosti: 2024, Kaliště" }),
      { button: 0, ctrlKey: false },
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Smazat" }));
    expect(screen.getByText("Smazat kroniku 2024?")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Smazat" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/chronicle/entries/a", {
        method: "DELETE",
      }),
    );
  });

  it("throws the new chronicle being set up away after asking in place", async () => {
    const fetchMock = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    renderSidebar([], MUNICIPALITIES, { municipalityName: null });

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Možnosti: Nová kronika" }),
      { button: 0, ctrlKey: false },
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Smazat" }));
    expect(screen.getByText("Smazat rozpracovanou kroniku?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Smazat" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/setup/draft", {
        method: "DELETE",
      }),
    );
  });

  it("lists chronicles of all municipalities with the municipality name, newest change first", () => {
    renderSidebar([
      chronicle("a", 2024, "m1", "2026-12-01T10:00:00Z"),
      chronicle("b", 2025, "m2", "2026-12-07T10:00:00Z"),
    ]);
    const links = chronicleLinks();
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "/chronicle/b",
      "/chronicle/a",
    ]);
    expect(links[0].textContent).toContain("2025");
    expect(links[0].textContent).toContain("Kaliště");
    expect(links[1].textContent).toContain("Testovací obec");
  });

  it("shows ten chronicles and the rest after Zobrazit víc", () => {
    renderSidebar(
      Array.from({ length: 12 }, (_, i) =>
        chronicle(
          `c${i}`,
          2000 + i,
          "m1",
          `2026-12-${String(20 - i).padStart(2, "0")}T10:00:00Z`,
        ),
      ),
    );
    expect(chronicleLinks()).toHaveLength(10);
    fireEvent.click(screen.getByRole("button", { name: "Zobrazit víc" }));
    expect(chronicleLinks()).toHaveLength(12);
    expect(screen.queryByRole("button", { name: "Zobrazit víc" })).toBeNull();
  });

  it("filters chronicles by year or municipality name", () => {
    renderSidebar([
      chronicle("a", 2024, "m1", "2026-12-01T10:00:00Z"),
      chronicle("b", 2025, "m2", "2026-12-07T10:00:00Z"),
      chronicle("c", 2023, "m2", "2026-12-02T10:00:00Z"),
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Hledat kroniku" }));
    const filter = screen.getByRole("searchbox", { name: "Hledat kroniku" });
    fireEvent.change(filter, { target: { value: "Kal" } });
    expect(chronicleLinks().map((l) => l.getAttribute("href"))).toEqual([
      "/chronicle/b",
      "/chronicle/c",
    ]);
    fireEvent.change(filter, { target: { value: "2024" } });
    expect(chronicleLinks().map((l) => l.getAttribute("href"))).toEqual([
      "/chronicle/a",
    ]);
  });

  it("lists the user's municipalities, each linking to its page", () => {
    pathname = "/municipalities/m2";
    renderSidebar([chronicle("a", 2024, "m1", "2026-12-01T10:00:00Z")]);
    const links = within(
      screen.getByRole("list", { name: "Obce" }),
    ).getAllByRole("link");
    expect(links.map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
      ["Kaliště", "/municipalities/m2"],
      ["Testovací obec", "/municipalities/m1"],
    ]);
    expect(links[0].getAttribute("aria-current")).toBe("page");
  });

  it("opens a new chronicle at /new", () => {
    pathname = "/new";
    renderSidebar([]);
    const link = screen.getByRole("link", { name: "Nová kronika" });
    expect(link.getAttribute("href")).toBe("/new");
    expect(link.getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps Podklady, Nastavení obce and Uživatelé out of the user menu and offers Změna hesla and Claude Code", async () => {
    renderSidebar([chronicle("a", 2024, "m1", "2026-12-01T10:00:00Z")]);
    const trigger = screen.getByRole("button", { name: /Martin/ });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    const menu = await screen.findByRole("menu");
    const items = within(menu)
      .getAllByRole("menuitem")
      .map((i) => i.textContent);
    expect(items).toEqual([
      "Claude Code a další nástroje",
      "Změna hesla",
      "Odhlásit se",
    ]);
    expect(
      within(menu)
        .getByRole("menuitem", { name: "Změna hesla" })
        .getAttribute("href"),
    ).toBe("/account");
    expect(
      within(menu)
        .getByRole("menuitem", { name: "Claude Code a další nástroje" })
        .getAttribute("href"),
    ).toBe("/connect");
  });

  it("shows a hint instead of lists when the user has no chronicle yet", () => {
    renderSidebar([], []);
    expect(
      screen.getByText(
        "Kroniky se tu objeví, jakmile s Dalimilem založíte první.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Kroniky" })).toBeNull();
    expect(screen.queryByRole("list", { name: "Obce" })).toBeNull();
  });
});
