import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/app/(dashboard)/current-user", () => ({
  requireUser: async () => ({ id: "u1" }),
}));
vi.mock("@/components/workspace/chronicle-list-context", () => ({
  useChronicleList: () => ({ refresh: async () => {} }),
}));

let invite: Record<string, unknown> | null = null;
let member = false;
vi.mock("@/container", () => ({
  getContainer: () => ({
    inviteRepository: { findByToken: async () => invite },
    municipalityMemberRepository: { isMember: async () => member },
    municipalityRepository: {
      findById: async () => ({ id: "m1", name: "Testovací obec" }),
    },
  }),
}));

const { default: InvitePage } = await import("../page");
const open = () => InvitePage({ params: Promise.resolve({ token: "abc123" }) });

afterEach(cleanup);

describe("/invite/[token]", () => {
  it("offers to accept a valid invitation", async () => {
    invite = {
      id: "i1",
      municipalityId: "m1",
      usedAt: null,
      expiresAt: new Date(Date.now() + 86_400_000),
    };
    member = false;
    render(await open());
    expect(
      screen.getByText("Pozvánka do obce Testovací obec"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Přijmout" }),
    ).toBeInTheDocument();
  });

  it("says in Czech that a used invitation no longer holds", async () => {
    invite = {
      id: "i1",
      municipalityId: "m1",
      usedAt: new Date(),
      expiresAt: new Date(Date.now() + 86_400_000),
    };
    member = false;
    render(await open());
    expect(
      screen.getByText("Pozvánka už neplatí. Požádejte o novou."),
    ).toBeInTheDocument();
  });

  it("lets a member straight in", async () => {
    invite = {
      id: "i1",
      municipalityId: "m1",
      usedAt: null,
      expiresAt: new Date(),
    };
    member = true;
    await expect(open()).rejects.toThrow("REDIRECT /municipalities/m1");
  });
});
