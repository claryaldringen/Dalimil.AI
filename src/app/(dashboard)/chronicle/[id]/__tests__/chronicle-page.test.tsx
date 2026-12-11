import { describe, it, expect, vi } from "vitest";
import type { ReactElement } from "react";

// What the page asked, in order.
const asked: string[] = [];
vi.mock("next/navigation", () => ({ notFound: vi.fn(), redirect: vi.fn() }));
vi.mock("../../../current-user", () => ({
  EXPIRED_LOGIN: "/login?expired=1",
  getCurrentUser: async () => ({ id: "u1" }),
}));
vi.mock("@/container", () => ({ getContainer: () => ({}) }));
vi.mock("@/application/access/require-member", () => ({
  requireChronicleAccess: async () => ({
    id: "e1",
    title: "Kronika 2025",
    content: "",
    year: 2025,
    period: null,
    status: "draft",
    municipalityId: "m1",
  }),
}));
vi.mock("@/application/use-cases/run-chronicle-chat", () => ({
  isChronicleTurnRunning: () => {
    asked.push("running");
    return true;
  },
  loadChronicleConversation: async () => {
    asked.push("messages");
    return [];
  },
}));
vi.mock("@/components/workspace/chronicle-workspace", () => ({
  ChronicleWorkspace: () => null,
}));

const { default: ChroniclePage } = await import("../page");

describe("chronicle page", () => {
  it("asks whether a turn runs before loading the conversation", async () => {
    const page = (await ChroniclePage({
      params: Promise.resolve({ id: "e1" }),
    })) as ReactElement<{ turnRunning?: boolean }>;

    expect(page.props.turnRunning).toBe(true);
    // A turn that ends in between has its reply stored already, so the page
    // never takes it for a reply that broke off and asks again.
    expect(asked).toEqual(["running", "messages"]);
  });
});
