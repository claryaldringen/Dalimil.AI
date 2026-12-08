import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("next-auth/react", () => ({
  signIn: vi.fn(),
  getProviders: async () => null,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const { RegisterForm } = await import("../register-form");

afterEach(cleanup);

describe("RegisterForm", () => {
  it("with an invitation, signing in instead comes back to accept it", () => {
    render(
      <RegisterForm
        invite={{ token: "abc123", municipalityName: "Testovací obec" }}
      />,
    );
    expect(screen.getByRole("link", { name: "Přihlásit se" })).toHaveAttribute(
      "href",
      "/login?callbackUrl=%2Finvite%2Fabc123",
    );
  });

  it("without one, signing in is the plain sign-in", () => {
    render(<RegisterForm invite={null} />);
    expect(screen.getByRole("link", { name: "Přihlásit se" })).toHaveAttribute(
      "href",
      "/login",
    );
  });
});
