import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/components/workspace/chronicle-list-context", () => ({
  useChronicleList: () => ({ refresh: async () => {} }),
}));

const { MunicipalityPeople } = await import("../municipality-people");

let calls: Array<{ url: string; method: string }> = [];
const writeText = vi.fn(async () => {});

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method });
      if (url.endsWith("/invites") && method === "POST") {
        return Response.json(
          {
            invite: {
              id: "i3",
              token: "abc123",
              expiresAt: "2026-12-15T12:00:00.000Z",
            },
          },
          { status: 201 },
        );
      }
      return Response.json({ ok: true });
    }),
  );
  Object.assign(navigator, { clipboard: { writeText } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderPeople = () =>
  render(
    <MunicipalityPeople
      municipalityId="m1"
      municipalityName="Testovací obec"
      members={[
        { id: "u1", name: "Martin", email: "martin@example.com", you: true },
        {
          id: "u2",
          name: "Jana Nováková",
          email: "jana@example.com",
          you: false,
        },
      ]}
      invites={[]}
      summary={{ chronicles: 2, materials: 340 }}
    />,
  );

describe("MunicipalityPeople", () => {
  it("lists the members, you without a remove button", () => {
    renderPeople();
    const list = screen.getByRole("list", { name: "Lidé s přístupem" });
    expect(within(list).getByText("Martin")).toBeInTheDocument();
    expect(within(list).getByText("(vy)")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Odebrat z obce: Jana Nováková" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Odebrat z obce: Martin" }),
    ).not.toBeInTheDocument();
  });

  it("creates an invitation link and shows it in place with a copy button", async () => {
    renderPeople();
    fireEvent.click(screen.getByRole("button", { name: "Pozvat" }));

    const link = await screen.findByRole("textbox", {
      name: "Odkaz s pozvánkou",
    });
    expect(link).toHaveValue(`${window.location.origin}/invite/abc123`);
    expect(calls).toContainEqual({
      url: "/api/municipalities/m1/invites",
      method: "POST",
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Kopírovat odkaz" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        `${window.location.origin}/invite/abc123`,
      ),
    );
    expect(await screen.findByText("Zkopírováno")).toBeInTheDocument();
  });

  it("removes another member after asking in place", async () => {
    renderPeople();
    fireEvent.click(
      screen.getByRole("button", { name: "Odebrat z obce: Jana Nováková" }),
    );
    expect(
      screen.getByText(/Její účet zůstane|Účet zůstane/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Odebrat" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        url: "/api/municipalities/m1/members/u2",
        method: "DELETE",
      }),
    );
    await waitFor(() =>
      expect(screen.queryByText("Jana Nováková")).not.toBeInTheDocument(),
    );
  });
});
