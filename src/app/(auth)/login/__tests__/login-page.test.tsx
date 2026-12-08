import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const signIn = vi.hoisted(() => vi.fn(async () => ({ error: null })));
const push = vi.fn();
vi.mock("next-auth/react", () => ({ signIn, getProviders: async () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const { default: LoginPage } = await import("../page");

beforeEach(() => {
  push.mockClear();
  window.history.replaceState(
    null,
    "",
    "/login?callbackUrl=%2Finvite%2Fabc123",
  );
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("login page", () => {
  it("signs in and returns to the invitation", async () => {
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "jana@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Heslo"), {
      target: { value: "tajneheslo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Přihlásit se" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/invite/abc123"));
  });

  it("offers to register with the invitation", () => {
    render(<LoginPage />);
    expect(screen.getByRole("link", { name: "Registrace" })).toHaveAttribute(
      "href",
      "/register?invite=abc123",
    );
  });
});
