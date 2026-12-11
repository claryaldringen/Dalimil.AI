import { describe, it, expect, vi } from "vitest";
import { fakeContainer } from "@/application/mcp/__tests__/fake-container";

const f = fakeContainer();
vi.mock("@/container", () => ({ getContainer: () => f.container }));
vi.mock("@/app/api/_lib/bearer", () => ({
  authenticateBearer: async (request: Request) => {
    const header = request.headers.get("authorization");
    if (header === "Bearer dlm_good") {
      return { tokenId: "t1", userId: "u1" };
    }
    if (header === "Bearer dlm_nomunicipality") {
      return { tokenId: "t2", userId: "u2" };
    }
    return null;
  },
}));

const { GET, POST, DELETE } = await import("../route");

let id = 0;
async function rpc(
  method: string,
  params: Record<string, unknown> = {},
  headers: Record<string, string> = { Authorization: "Bearer dlm_good" },
) {
  const res = await POST(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-06-18",
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    }),
  );
  return {
    status: res.status,
    body: res.status === 200 ? await res.json() : null,
  };
}

describe("/api/mcp", () => {
  it("does not hold an event stream open (stateless server)", async () => {
    const request = (method: string) =>
      new Request("http://localhost/api/mcp", {
        method,
        headers: {
          Authorization: "Bearer dlm_good",
          Accept: "text/event-stream",
        },
      });
    const get = await (GET as (r: Request) => Promise<Response>)(
      request("GET"),
    );
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST");
    const del = await (DELETE as (r: Request) => Promise<Response>)(
      request("DELETE"),
    );
    expect(del.status).toBe(405);
  });

  it("answers the version probe of newer clients at once with method not found", async () => {
    // Claude Code first asks server/discover in a newer protocol version and
    // only falls back once it gets an answer to that request (or times out).
    for (const version of ["2026-07-28", "2025-06-18"]) {
      const { status, body } = await rpc(
        "server/discover",
        {},
        { Authorization: "Bearer dlm_good", "MCP-Protocol-Version": version },
      );
      expect(status).toBe(200);
      expect(body).toMatchObject({
        jsonrpc: "2.0",
        id,
        error: { code: -32601 },
      });
    }
  });

  it("401 without a valid token", async () => {
    expect((await rpc("tools/list", {}, {})).status).toBe(401);
    expect(
      (await rpc("tools/list", {}, { Authorization: "Bearer dlm_bad" })).status,
    ).toBe(401);
  });

  it("initializes with the workflow as instructions", async () => {
    const { status, body } = await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(status).toBe(200);
    expect(body.result.serverInfo.name).toBe("dalimil");
    expect(body.result.instructions).toContain("open_chronicle");
  });

  it("lists the chronicle tools", async () => {
    const { body } = await rpc("tools/list");
    const names = body.result.tools.map((t: { name: string }) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "list_chronicles",
        "create_chronicle",
        "open_chronicle",
        "read_materials",
        "read_chronicle",
        "read_upload",
      ]),
    );
    expect(names).not.toContain("fetch_public_data");
  });

  it("offers record_exchange only without the plugin", async () => {
    const generic = await rpc("tools/list");
    const plugin = await rpc(
      "tools/list",
      {},
      {
        Authorization: "Bearer dlm_good",
        "X-Dalimil-Client": "claude-code-plugin",
      },
    );
    const names = (body: { result: { tools: { name: string }[] } }) =>
      body.result.tools.map((t) => t.name);
    expect(names(generic.body)).toContain("record_exchange");
    expect(names(plugin.body)).not.toContain("record_exchange");
    expect(names(plugin.body)).toContain("close_chronicle");
  });

  it("calls a tool", async () => {
    const { body } = await rpc("tools/call", {
      name: "list_chronicles",
      arguments: {},
    });
    const result = JSON.parse(body.result.content[0].text);
    expect(
      result.chronicles.map((c: { chronicleId: string }) => c.chronicleId),
    ).toEqual(["e1"]);
  });

  it("reports a foreign chronicle as not found", async () => {
    const { body } = await rpc("tools/call", {
      name: "open_chronicle",
      arguments: { chronicleId: "e-other" },
    });
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toBe("Kronika nenalezena.");
  });

  it("tells a user without a municipality to create a chronicle in the app", async () => {
    const headers = { Authorization: "Bearer dlm_nomunicipality" };
    const list = await rpc(
      "tools/call",
      { name: "list_chronicles", arguments: {} },
      headers,
    );
    expect(list.body.result.isError).toBeFalsy();
    expect(JSON.parse(list.body.result.content[0].text)).toEqual({
      chronicles: [],
      note: "Nejdřív v aplikaci založte kroniku.",
    });
    const create = await rpc(
      "tools/call",
      { name: "create_chronicle", arguments: { year: 2024 } },
      headers,
    );
    expect(create.body.result.isError).toBe(true);
    expect(create.body.result.content[0].text).toBe(
      "Nejdřív v aplikaci založte kroniku.",
    );
  });
});
