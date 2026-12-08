import { describe, it, expect, vi } from "vitest";
import { NotFoundError } from "@/domain/errors";
import type { ChronicleUIMessage } from "@/lib/chronicle-chat";
import { fakeContainer } from "@/application/mcp/__tests__/fake-container";
import { handleClaudeCodeHook } from "../handle-claude-code-hook";

const auth = { tokenId: "t1", userId: "u1" };
const TOOL = "mcp__plugin_dalimil_dalimil__";

const text = (m: ChronicleUIMessage) =>
  m.parts
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join("");

function setup() {
  const f = fakeContainer();
  const hook = (input: Record<string, unknown>) =>
    handleClaudeCodeHook(f.container, auth, {
      session_id: "s1",
      ...input,
    } as Parameters<typeof handleClaudeCodeHook>[2]);
  const open = () =>
    hook({
      hook_event_name: "PostToolUse",
      tool_name: `${TOOL}open_chronicle`,
      tool_input: { chronicleId: "e1" },
    });
  const prompt = (p: string) =>
    hook({ hook_event_name: "UserPromptSubmit", prompt: p });
  const stop = (reply: string) =>
    hook({ hook_event_name: "Stop", last_assistant_message: reply });
  const appMessage = (id: string, t: string) =>
    f.container.chronicleMessageRepository.saveMessages("e1", [
      {
        id,
        role: "user",
        message: { id, role: "user", parts: [{ type: "text", text: t }] },
      },
    ]);
  return { f, hook, open, prompt, stop, appMessage };
}

describe("handleClaudeCodeHook", () => {
  it("binds open_chronicle only for a member", async () => {
    const { f, open, prompt } = setup();
    f.memberOf.splice(0);
    await expect(open()).rejects.toBeInstanceOf(NotFoundError);
    expect(f.links).toHaveLength(0);
    f.memberOf.push("m1");
    await open();
    await prompt("Napiš úvod.");
    expect(f.links).toHaveLength(1);
    expect(f.messages()).toHaveLength(1);
  });

  it("stores nothing from a session that has not opened a chronicle", async () => {
    const { f, prompt, stop } = setup();
    expect(await prompt("Oprav mi test v Javě.")).toEqual({});
    expect(await stop("Hotovo.")).toEqual({});
    expect(f.messages()).toHaveLength(0);
  });

  it("stores the prompt of a bound session with its source", async () => {
    const { f, open, prompt } = setup();
    expect(await open()).toEqual({});
    expect(await prompt("Napiš úvod.")).toEqual({});
    const [m] = f.messages();
    expect(m.role).toBe("user");
    expect(m.metadata).toEqual({ source: "claude-code" });
    expect(text(m)).toBe("Napiš úvod.");
  });

  it("passes an app message written after binding on once", async () => {
    const { open, prompt, appMessage } = setup();
    await open();
    await appMessage("app-1", "Doplň pouť.");
    expect(await prompt("Pokračuj.")).toEqual({
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
        additionalContext: "Mezitím v aplikaci Dalimil:\nUživatel: Doplň pouť.",
      },
    });
    expect(await prompt("A dál?")).toEqual({});
  });

  it("keeps the passed-on text within Claude Code's context limit", async () => {
    const { open, prompt, appMessage } = setup();
    await open();
    await appMessage("app-1", "Starší dlouhá zpráva. ".repeat(800));
    await appMessage("app-2", "Doplň pouť.");
    const output = (await prompt("Pokračuj.")) as {
      hookSpecificOutput: { additionalContext: string };
    };
    const context = output.hookSpecificOutput.additionalContext;
    expect(context.length).toBeLessThanOrEqual(10_000);
    expect(context).toContain("Doplň pouť.");
  });

  it("does not pass on what was there before binding", async () => {
    const { open, prompt, appMessage } = setup();
    await appMessage("app-0", "Starší zpráva.");
    await open();
    expect(await prompt("Pokračuj.")).toEqual({});
  });

  it("stores the reply after the notes of its turn", async () => {
    const { f, open, prompt, stop } = setup();
    await open();
    await prompt("Napiš úvod.");
    expect(await stop("Úvod je napsaný.")).toEqual({});
    expect(await stop("")).toEqual({});
    const all = f.messages();
    expect(all.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(text(all[1])).toBe("Úvod je napsaný.");
    expect(all[1].metadata).toEqual({ source: "claude-code" });
  });

  it("ignores a binding older than two hours", async () => {
    const { f, open, prompt } = setup();
    await open();
    f.links[0].lastActivityAt = new Date(Date.now() - 3 * 60 * 60 * 1000);
    expect(await prompt("Napiš úvod.")).toEqual({});
    expect(f.messages()).toHaveLength(0);
  });

  it("refuses to bind a chronicle of another municipality", async () => {
    const { f, hook } = setup();
    await expect(
      hook({
        hook_event_name: "PostToolUse",
        tool_name: `${TOOL}open_chronicle`,
        tool_input: { chronicleId: "e-other" },
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(f.links).toHaveLength(0);
  });

  it("records nothing from a member removed after binding and drops the binding", async () => {
    const { f, open, prompt, stop, appMessage } = setup();
    await open();
    await appMessage("a1", "Zpráva z aplikace pro ostatní.");
    f.memberOf.splice(0);
    expect(await prompt("Napiš úvod.")).toEqual({});
    expect(await stop("Úvod je hotový.")).toEqual({});
    expect(f.messages().map(text)).toEqual(["Zpráva z aplikace pro ostatní."]);
    expect(f.links).toHaveLength(0);
  });

  it("close removes the binding", async () => {
    const { f, hook, open, prompt } = setup();
    await open();
    await hook({
      hook_event_name: "PostToolUse",
      tool_name: `${TOOL}close_chronicle`,
      tool_input: { chronicleId: "e1" },
    });
    expect(f.links).toHaveLength(0);
    await prompt("Teď něco jiného.");
    expect(f.messages()).toHaveLength(0);
  });

  it("reads the conversation once for a prompt", async () => {
    const { f, open, prompt, appMessage } = setup();
    await open();
    await appMessage("app-1", "Doplň pouť.");
    const findByEntry = vi.spyOn(
      f.container.chronicleMessageRepository,
      "findByEntry",
    );
    await prompt("Pokračuj.");
    expect(findByEntry).toHaveBeenCalledTimes(1);
  });

  it("does not store the same prompt twice in a row", async () => {
    const { f, open, prompt } = setup();
    await open();
    await prompt("Napiš úvod.");
    await prompt("Napiš úvod.");
    expect(f.messages()).toHaveLength(1);
  });

  it("answers other events with nothing", async () => {
    const { hook } = setup();
    expect(await hook({ hook_event_name: "SessionStart" })).toEqual({});
    expect(
      await hook({
        hook_event_name: "PostToolUse",
        tool_name: "Bash",
        tool_input: { command: "ls" },
      }),
    ).toEqual({});
  });
});
