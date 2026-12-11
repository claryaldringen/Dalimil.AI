import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  useRouter: () => ({ push, refresh }),
}));
vi.mock("@/app/(dashboard)/current-user", () => ({
  requireUser: async () => ({ id: "u1" }),
}));
vi.mock("@/components/workspace/app-sidebar", () => ({
  SidebarToggle: () => null,
}));
vi.mock("@/components/workspace/chronicle-list-context", () => ({
  useChronicleList: () => ({ refresh: async () => {} }),
}));

let members = 1;
let memberOf = ["m1"];
/** The municipality's water stations (source chmu_hydro). */
let hydroSource: object | null = null;
vi.mock("@/container", () => ({
  getContainer: () => ({
    municipalityRepository: {
      findById: async () => ({
        id: "m1",
        name: "Testovací obec",
        district: "Pelhřimov",
        region: "Kraj Vysočina",
        ico: "00248363",
        websiteUrl: "https://www.testovaci-obec.cz",
        munipolisSlug: null,
        cisObce: "548111",
        nutsOkres: "CZ0633",
        aiModelId: null,
        chronicleStyleText: null,
      }),
    },
    municipalityMemberRepository: {
      isMember: async (_u: string, id: string) => memberOf.includes(id),
    },
    userRepository: {
      findByMunicipality: async () =>
        Array.from({ length: members }, (_, i) => ({
          id: i === 0 ? "u1" : `u${i + 1}`,
          name: `Člověk ${i + 1}`,
          email: `clovek${i + 1}@example.com`,
        })),
    },
    inviteRepository: { findByMunicipality: async () => [] },
    chronicleEntryRepository: {
      findByMunicipality: async () => [
        { id: "e23", year: 2023, period: null, status: "published" },
        { id: "e24", year: 2024, period: null, status: "draft" },
      ],
    },
    knowledgeItemRepository: { countByMunicipality: async () => 340 },
    municipalitySourceRepository: {
      findByMunicipalityAndAdapter: async (_id: string, adapterId: string) =>
        adapterId === "chmu_hydro" ? hydroSource : null,
    },
  }),
}));

const { default: MunicipalityPage } =
  await import("@/app/(dashboard)/municipalities/[id]/page");

const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
  Response.json({ deleted: true }),
);

beforeEach(() => {
  members = 1;
  memberOf = ["m1"];
  hydroSource = null;
  push.mockClear();
  refresh.mockClear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => Response.json({ deleted: true }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function renderPage() {
  render(await MunicipalityPage({ params: Promise.resolve({ id: "m1" }) }));
}

describe("municipality page", () => {
  it("shows the municipality's chronicles, template summary and data", async () => {
    await renderPage();
    expect(
      screen.getByRole("heading", { level: 1, name: "Testovací obec" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/okres Pelhřimov/)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Nová kronika pro Testovací obec/ }),
    ).toHaveAttribute("href", "/new?municipality=m1");

    const chronicles = screen.getByRole("list", { name: "Kroniky obce" });
    const links = within(chronicles).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "/chronicle/e24",
      "/chronicle/e23",
    ]);
    expect(links[0]).toHaveTextContent("2024");

    expect(screen.getByText(/výchozí kapitoly/i)).toBeInTheDocument();
    expect(screen.getByText("00248363")).toBeInTheDocument();
    expect(screen.getByText("548111")).toBeInTheDocument();

    const headings = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);
    expect(headings).toEqual([
      "Kroniky",
      "Vzor kroniky",
      "Podklady",
      "Lidé s přístupem",
      "Údaje o obci a psaní",
    ]);
  });

  it("shows the public sources and the website reading as a status", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("/crawl")) {
        return Response.json({
          websiteUrl: "https://www.testovaci-obec.cz",
          documents: 5,
          job: {
            status: "completed",
            pagesCrawled: 14,
            startedAt: "2025-02-03T08:00:00.000Z",
            completedAt: "2025-02-03T08:05:00.000Z",
            errorMessage: null,
          },
        });
      }
      return Response.json({});
    });
    await renderPage();

    // Computed on the server with the page, so a refresh after saving a
    // code shows the new state.
    const list = screen.getByRole("list", {
      name: "Veřejná data pro psaní",
    });
    expect(screen.getByText(/Za rok 2024\./)).toBeInTheDocument();
    expect(
      within(list).getByText("Rozpočet obce (Monitor státní pokladny)"),
    ).toBeInTheDocument();
    expect(
      within(list).getByText(
        "Hlášení obce (Munipolis) – obec nemá profil na Munipolis",
      ),
    ).toBeInTheDocument();
    expect(within(list).getByText("Počasí (ČHMÚ)")).toBeInTheDocument();
    expect(
      await screen.findByText(
        "Přečteno: 14 stránek a 5 dokumentů, naposledy 3. 2. 2025.",
      ),
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([url]) => url.includes("/public-data")),
    ).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Načíst znovu" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/municipalities/m1/crawl",
        expect.objectContaining({ method: "POST" }),
      ),
    );
  });

  it("reads the water levels only with a water station, and updates when the stations change", async () => {
    await renderPage();
    expect(
      within(
        screen.getByRole("list", { name: "Veřejná data pro psaní" }),
      ).getByText("Vodní stavy (ČHMÚ) – obec nemá vybranou vodoměrnou stanici"),
    ).toBeInTheDocument();
    cleanup();

    hydroSource = {
      id: "s2",
      config: {
        stations: [
          { stationId: "H1", stationName: "Zbečno", streamName: "Berounka" },
        ],
      },
    };
    await renderPage();
    expect(
      within(
        screen.getByRole("list", { name: "Veřejná data pro psaní" }),
      ).getByText("Vodní stavy (ČHMÚ)"),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Odebrat stanici Zbečno" }),
    );
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("says when the website was never read", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/crawl")
        ? Response.json({
            websiteUrl: "https://www.testovaci-obec.cz",
            documents: 0,
            job: null,
          })
        : Response.json({ sources: [] }),
    );
    await renderPage();
    expect(await screen.findByText("Web se zatím nečetl.")).toBeInTheDocument();
  });

  it("says so when the website status cannot be loaded", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/crawl")
        ? Response.json({ error: "x" }, { status: 500 })
        : Response.json({ sources: [] }),
    );
    await renderPage();
    expect(
      await screen.findByText("Stav webu se nepodařilo načíst."),
    ).toBeInTheDocument();
  });

  it("asks for confirmation in place and says what will be deleted", async () => {
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Opustit obec" }));

    expect(
      screen.getByText(/Smaže se i 2 kroniky a 340 podkladů\./),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Opustit a smazat obec" }),
    );
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/municipalities/m1/membership",
        expect.objectContaining({
          method: "DELETE",
          body: JSON.stringify({ deleteIfLast: true }),
        }),
      ),
    );
    await waitFor(() => expect(push).toHaveBeenCalledWith("/"));
  });

  it("warns about the deletion when the others have left in the meantime", async () => {
    members = 3;
    // The others left after the page was loaded: the server says so once.
    let othersLeft = false;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/membership") && !othersLeft) {
        othersLeft = true;
        expect(init?.body).toBe(JSON.stringify({ deleteIfLast: false }));
        return Response.json(
          {
            error: "Jste v obci poslední",
            lastMember: true,
            summary: { chronicles: 2, materials: 340 },
          },
          { status: 409 },
        );
      }
      return Response.json({ deleted: true });
    });
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Opustit obec" }));
    fireEvent.click(screen.getByRole("button", { name: "Ano, opustit obec" }));

    expect(
      await screen.findByText(/Smaže se i 2 kroniky a 340 podkladů\./),
    ).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Opustit a smazat obec" }),
    );
    await waitFor(() =>
      expect(fetchMock).toHaveBeenLastCalledWith(
        "/api/municipalities/m1/membership",
        expect.objectContaining({
          body: JSON.stringify({ deleteIfLast: true }),
        }),
      ),
    );
    await waitFor(() => expect(push).toHaveBeenCalledWith("/"));
  });

  it("only leaves when others stay members", async () => {
    members = 3;
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Opustit obec" }));
    expect(screen.queryByText(/Smaže se/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Ano, opustit obec" }),
    ).toBeInTheDocument();
  });

  it("is not found for a municipality the user does not belong to", async () => {
    memberOf = [];
    await expect(
      MunicipalityPage({ params: Promise.resolve({ id: "m1" }) }),
    ).rejects.toThrow("NOT_FOUND");
  });
});
