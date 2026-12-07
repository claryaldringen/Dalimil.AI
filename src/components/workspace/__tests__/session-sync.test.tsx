import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, waitFor } from "@testing-library/react";

const update = vi.fn(async () => null);
let sessionMunicipalityId: string | null = null;
vi.mock("next-auth/react", () => ({
  useSession: () => ({
    data: { user: { municipalityId: sessionMunicipalityId } },
    status: "authenticated",
    update,
  }),
}));

const { SessionSync } = await import("../session-sync");

describe("SessionSync", () => {
  beforeEach(() => {
    update.mockClear();
    sessionMunicipalityId = null;
  });

  it("refreshes a session that does not know the user's municipality yet", async () => {
    render(<SessionSync municipalityId="m1" />);
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
  });

  it("leaves a current session alone", async () => {
    sessionMunicipalityId = "m1";
    render(<SessionSync municipalityId="m1" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(update).not.toHaveBeenCalled();
  });

  it("refreshes only once for the same difference", async () => {
    const { rerender } = render(<SessionSync municipalityId="m1" />);
    rerender(<SessionSync municipalityId="m1" />);
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(update).toHaveBeenCalledTimes(1);
  });
});
