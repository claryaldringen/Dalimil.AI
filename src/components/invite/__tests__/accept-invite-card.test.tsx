import { describe, it, expect, vi, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const push = vi.fn();
const refresh = vi.fn(async () => {});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/components/workspace/chronicle-list-context", () => ({
  useChronicleList: () => ({ refresh }),
}));

const { AcceptInviteCard } = await import("../accept-invite-card");

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AcceptInviteCard", () => {
  it("accepts and opens the municipality page", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ municipalityId: "m1" }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <AcceptInviteCard token="abc123" municipalityName="Testovací obec" />,
    );
    expect(
      screen.getByText("Pozvánka do obce Testovací obec"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Přijmout" }));
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/municipalities/m1"),
    );
    expect(fetchMock).toHaveBeenCalledWith("/api/invites/abc123/accept", {
      method: "POST",
    });
    expect(refresh).toHaveBeenCalled();
  });

  it("says in Czech when the invitation no longer holds", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { error: "Pozvánka už neplatí. Požádejte o novou." },
          { status: 410 },
        ),
      ),
    );
    render(
      <AcceptInviteCard token="abc123" municipalityName="Testovací obec" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Přijmout" }));
    expect(
      await screen.findByText("Pozvánka už neplatí. Požádejte o novou."),
    ).toBeInTheDocument();
  });
});
