import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactElement } from "react";

// What the page asked, in order.
const asked: string[] = [];
let running = false;
vi.mock("next/navigation", () => ({ notFound: vi.fn(), redirect: vi.fn() }));
vi.mock("../../current-user", () => ({
  requireUser: async () => ({ id: "u1" }),
}));
vi.mock("@/container", () => ({
  getContainer: () => ({
    chronicleDraftRepository: { get: async () => null },
  }),
}));
vi.mock("@/application/use-cases/run-setup-chat", () => ({
  isSetupTurnRunning: (userId: string) => {
    asked.push(`running:${userId}`);
    return running;
  },
  loadSetupConversation: async (_c: unknown, userId: string) => {
    asked.push(`messages:${userId}`);
    return [];
  },
}));
vi.mock("@/components/workspace/setup-workspace", () => ({
  SetupWorkspace: () => null,
}));

const { default: NewChroniclePage } = await import("../page");

const render = async () =>
  (await NewChroniclePage({
    searchParams: Promise.resolve({}),
  })) as ReactElement<{ turnRunning?: boolean }>;

describe("new chronicle page", () => {
  beforeEach(() => {
    asked.length = 0;
    running = false;
  });

  it("lets the chat wait for a turn still running on the server", async () => {
    running = true;
    expect((await render()).props.turnRunning).toBe(true);
    // Asked first: a turn that ends in between has its reply stored.
    expect(asked).toEqual(["running:u1", "messages:u1"]);
  });

  it("says when no turn runs", async () => {
    expect((await render()).props.turnRunning).toBe(false);
  });
});
