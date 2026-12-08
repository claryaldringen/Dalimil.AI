import { describe, it, expect, vi } from "vitest";
import { fakeContainer } from "@/application/mcp/__tests__/fake-container";

const f = fakeContainer();
vi.mock("@/container", () => ({ getContainer: () => f.container }));
vi.mock("@/app/api/_lib/bearer", () => ({
  authenticateBearer: async (request: Request) =>
    request.headers.get("authorization") === "Bearer dlm_good"
      ? { tokenId: "t1", userId: "u1", municipalityId: "m1" }
      : null,
}));

const { POST } = await import("../route");

const post = (body: string, authorization = "Bearer dlm_good") =>
  POST(
    new Request("http://localhost/api/claude-code/hooks", {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Type": "application/json",
      },
      body,
    }),
  );

describe("POST /api/claude-code/hooks", () => {
  it("needs a valid token", async () => {
    expect((await post("{}", "Bearer dlm_bad")).status).toBe(401);
  });

  it("refuses a body that is too large or not JSON", async () => {
    expect((await post("x".repeat(200_001))).status).toBe(413);
    expect((await post("not json")).status).toBe(400);
    expect(
      (await post(JSON.stringify({ hook_event_name: "Stop" }))).status,
    ).toBe(400);
  });

  it("does not bind a chronicle of another municipality", async () => {
    const res = await post(
      JSON.stringify({
        hook_event_name: "PostToolUse",
        session_id: "s1",
        tool_name: "mcp__plugin_dalimil_dalimil__open_chronicle",
        tool_input: { chronicleId: "e-other" },
      }),
    );
    expect(res.status).toBe(404);
  });

  it("binds a session and returns the hook output as JSON", async () => {
    const bind = await post(
      JSON.stringify({
        hook_event_name: "PostToolUse",
        session_id: "s1",
        tool_name: "mcp__plugin_dalimil_dalimil__open_chronicle",
        tool_input: { chronicleId: "e1" },
      }),
    );
    expect(bind.status).toBe(200);
    expect(await bind.json()).toEqual({});
    const prompt = await post(
      JSON.stringify({
        hook_event_name: "UserPromptSubmit",
        session_id: "s1",
        prompt: "Napiš úvod.",
      }),
    );
    expect(await prompt.json()).toEqual({});
    expect(f.messages()).toHaveLength(1);
  });
});
