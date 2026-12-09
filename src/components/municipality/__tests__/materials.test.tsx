import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Materials } from "../materials";

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let facts: Array<Record<string, unknown>> = [];
let uploads: Array<Record<string, unknown>> = [];

function respond(url: string, method: string, body: unknown): Response {
  const path = url.split("?")[0];
  if (path.endsWith("/knowledge-items") && method === "GET") {
    const types = new URL(url, "http://x").searchParams.get("sourceTypes");
    return Response.json({
      items: types === "manual,question,web" ? facts : [],
    });
  }
  if (path.includes("/knowledge-items/") && method === "PATCH") {
    return Response.json({ item: { ...facts[0], ...(body as object) } });
  }
  if (path.endsWith("/uploads") && method === "GET") {
    return Response.json({ uploads });
  }
  if (path.includes("/uploads/") && method === "DELETE") {
    return Response.json({ ok: true });
  }
  if (path.endsWith("/public-data") && method === "GET") {
    return Response.json({
      year: 2024,
      sources: [
        {
          source: "weather",
          label: "Počasí (ČHMÚ)",
          items: 12,
          fetchedAt: "2025-02-03T08:00:00.000Z",
        },
        {
          source: "budget",
          label: "Rozpočet obce (Monitor státní pokladny)",
          items: 0,
          fetchedAt: null,
          needs: "Obec nemá IČO.",
        },
      ],
    });
  }
  if (path.endsWith("/public-data") && method === "POST") {
    return Response.json({
      result: {
        source: "weather",
        label: "Počasí (ČHMÚ)",
        ok: true,
        created: 0,
      },
    });
  }
  if (path.endsWith("/crawl")) {
    return Response.json({ job: null, websiteUrl: null });
  }
  return Response.json({ error: "unexpected" }, { status: 500 });
}

beforeEach(() => {
  calls = [];
  facts = [
    {
      id: "k1",
      title: "Pouť ke sv. Anně",
      content: "Konala se 26. července.",
      date: "2024-07-26T00:00:00.000Z",
      sourceType: "manual",
    },
  ];
  uploads = [
    {
      id: "up1",
      fileName: "zapis-2024.pdf",
      status: "completed",
      itemsCreated: 12,
      createdAt: "2025-01-05T10:00:00.000Z",
    },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url: input, method, body });
      return respond(input, method, body);
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderMaterials = () =>
  render(
    <Materials municipalityId="m1" years={[2024, 2023]} defaultYear={2024} />,
  );

describe("Materials", () => {
  it("shows facts and saves an inline edit", async () => {
    renderMaterials();
    fireEvent.click(screen.getByRole("tab", { name: "Fakta" }));
    expect(await screen.findByText("Pouť ke sv. Anně")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Upravit: Pouť ke sv. Anně" }),
    );
    fireEvent.change(screen.getByLabelText("Název"), {
      target: { value: "Pouť ke sv. Anně a Jáchymovi" },
    });
    fireEvent.change(screen.getByLabelText("Text"), {
      target: { value: "Konala se 27. července." },
    });
    fireEvent.change(screen.getByLabelText("Datum"), {
      target: { value: "2024-07-27" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Uložit" }));

    await waitFor(() =>
      expect(calls).toContainEqual({
        url: "/api/municipalities/m1/knowledge-items/k1",
        method: "PATCH",
        body: {
          title: "Pouť ke sv. Anně a Jáchymovi",
          content: "Konala se 27. července.",
          date: "2024-07-27",
        },
      }),
    );
    expect(
      await screen.findByText("Pouť ke sv. Anně a Jáchymovi"),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Název")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("asks inline before deleting a fact", async () => {
    renderMaterials();
    fireEvent.click(screen.getByRole("tab", { name: "Fakta" }));
    await screen.findByText("Pouť ke sv. Anně");
    fireEvent.click(
      screen.getByRole("button", { name: "Smazat: Pouť ke sv. Anně" }),
    );
    expect(screen.getByText("Opravdu smazat?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Nechat" }));
    expect(screen.queryByText("Opravdu smazat?")).not.toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("says an older chronicle serves as the template", async () => {
    uploads.push({
      id: "up2",
      fileName: "kronika-2019.pdf",
      status: "completed",
      itemsCreated: 0,
      documentType: "older_chronicle",
      createdAt: "2025-01-04T10:00:00.000Z",
    });
    renderMaterials();
    const row = (await screen.findByText("kronika-2019.pdf")).closest("li")!;
    expect(
      within(row).getByText("Starší kronika – podle ní je vzor kroniky"),
    ).toBeInTheDocument();
  });

  it("says an older chronicle whose content is used gives materials too", async () => {
    uploads.push({
      id: "up3",
      fileName: "Kronika2024.pdf",
      status: "completed",
      itemsCreated: 117,
      documentType: "older_chronicle",
      createdAt: "2025-01-04T10:00:00.000Z",
    });
    renderMaterials();
    const row = (await screen.findByText("Kronika2024.pdf")).closest("li")!;
    expect(
      within(row).getByText(
        "Starší kronika – podle ní je vzor kroniky, 117 podkladů",
      ),
    ).toBeInTheDocument();
  });

  it("deletes a file with its materials", async () => {
    renderMaterials();
    const row = (await screen.findByText("zapis-2024.pdf")).closest("li")!;
    expect(within(row).getByText(/12 podkladů/)).toBeInTheDocument();

    fireEvent.click(
      within(row).getByRole("button", { name: "Smazat: zapis-2024.pdf" }),
    );
    expect(within(row).getByText(/Opravdu smazat\?/)).toBeInTheDocument();
    expect(within(row).getByText(/i 12 podkladů z něj/)).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Smazat" }));

    await waitFor(() =>
      expect(calls).toContainEqual({
        url: "/api/municipalities/m1/uploads/up1",
        method: "DELETE",
        body: undefined,
      }),
    );
    await waitFor(() =>
      expect(screen.queryByText("zapis-2024.pdf")).not.toBeInTheDocument(),
    );
  });

  it("lists public data per source with the item count and offers to download again", async () => {
    renderMaterials();
    fireEvent.click(screen.getByRole("tab", { name: "Veřejná data" }));
    const row = (await screen.findByText("Počasí (ČHMÚ)")).closest("li")!;
    expect(within(row).getByText(/12 položek/)).toBeInTheDocument();
    expect(within(row).getByText(/3\. 2\. 2025/)).toBeInTheDocument();
    expect(
      calls.some(
        (c) => c.url === "/api/municipalities/m1/public-data?year=2024",
      ),
    ).toBe(true);

    const budget = screen
      .getByText("Rozpočet obce (Monitor státní pokladny)")
      .closest("li")!;
    expect(within(budget).getByText("Obec nemá IČO.")).toBeInTheDocument();

    fireEvent.click(
      within(row).getByRole("button", {
        name: "Stáhnout znovu: Počasí (ČHMÚ)",
      }),
    );
    await waitFor(() =>
      expect(calls).toContainEqual({
        url: "/api/municipalities/m1/public-data",
        method: "POST",
        body: { source: "weather", year: 2024 },
      }),
    );
    expect(await within(row).findByText(/nic nového/i)).toBeInTheDocument();
  });

  it("links a fact found on the internet to its page", async () => {
    facts.push({
      id: "k2",
      title: "Česko vyhrálo MS v hokeji",
      content: "Finále se hrálo 26. května v Praze.",
      date: "2024-05-26T00:00:00.000Z",
      sourceType: "web",
      sourceUrl: "https://cs.wikipedia.org/wiki/2024",
    });
    renderMaterials();
    fireEvent.click(screen.getByRole("tab", { name: "Fakta" }));
    expect(
      await screen.findByRole("link", { name: "cs.wikipedia.org" }),
    ).toHaveAttribute("href", "https://cs.wikipedia.org/wiki/2024");
  });

  it("filters materials by year and text", async () => {
    renderMaterials();
    fireEvent.click(screen.getByRole("tab", { name: "Fakta" }));
    await screen.findByText("Pouť ke sv. Anně");

    fireEvent.change(screen.getByLabelText("Rok"), {
      target: { value: "2023" },
    });
    fireEvent.change(screen.getByLabelText("Hledat v podkladech"), {
      target: { value: "pouť" },
    });
    await waitFor(() =>
      expect(calls.map((c) => c.url)).toContain(
        "/api/municipalities/m1/knowledge-items?sourceTypes=manual%2Cquestion%2Cweb&year=2023&q=pou%C5%A5",
      ),
    );
  });
});
