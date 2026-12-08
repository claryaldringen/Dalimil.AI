import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * The plugin's hook script runs on the user's machine for every prompt of
 * every Claude Code session. It must send nothing unless the session opened
 * a chronicle in the last two hours.
 */

const PLUGIN = resolve(__dirname, "../../claude-code-plugin");
const HOOK = join(PLUGIN, "scripts/hook.sh");
const TOKEN_VAR = "CLAUDE_PLUGIN_OPTION_TOKEN";
const URL_VAR = "CLAUDE_PLUGIN_OPTION_URL";

let dir: string;
let data: string;
let log: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dalimil-hook-"));
  data = join(dir, "data");
  log = join(dir, "curl.log");
  const bin = join(dir, "bin");
  mkdirSync(bin);
  // Stub curl: records its arguments, its config (headers) and its body.
  writeFileSync(
    join(bin, "curl"),
    `#!/bin/sh
echo "CALL $*" >> "${log}"
prev=""
for a in "$@"; do
  if [ "$prev" = "--config" ]; then cat "$a" >> "${log}"; fi
  prev="$a"
done
echo "BODY $(cat)" >> "${log}"
if [ -n "$STUB_FAIL" ]; then
  # Like curl: the error body is printed unless --fail was given.
  case " $* " in
    *" -f "*|*" --fail "*|*" -fsS "*|*" -sSf "*) exit 22 ;;
  esac
  printf '%s' '{"error":"Neplatný token."}'
  exit 0
fi
printf '%s' '{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":"x"}}'
`,
  );
  chmodSync(join(bin, "curl"), 0o755);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function run(
  mode: string,
  input: Record<string, unknown>,
  env: Record<string, string | undefined> = {},
) {
  const result = spawnSync("sh", [HOOK, mode], {
    input: JSON.stringify({ session_id: "s-1", ...input }),
    env: {
      PATH: `${join(dir, "bin")}:/usr/bin:/bin`,
      HOME: dir,
      NODE_ENV: "test" as const,
      CLAUDE_PLUGIN_DATA: data,
      [TOKEN_VAR]: "dlm_test",
      [URL_VAR]: "http://localhost:3007/",
      ...env,
    },
    encoding: "utf8",
  });
  return { status: result.status, stdout: result.stdout };
}

const logText = () => (existsSync(log) ? readFileSync(log, "utf8") : "");
const calls = () =>
  logText()
    .split("\n")
    .filter((l) => l.startsWith("CALL "));
const sessions = () => join(data, "sessions");
const marker = () => join(sessions(), "s-1.live");
const savedPrompt = () => join(sessions(), "s-1.prompt.json");
const ageMarker = (minutes: number) => {
  const then = new Date(Date.now() - minutes * 60 * 1000);
  utimesSync(marker(), then, then);
};
/** The -m (max seconds) of every request, in order. */
const maxTimes = () => calls().map((c) => Number(/ -m (\d+) /.exec(c)?.[1]));

const TOOL = "mcp__plugin_dalimil_dalimil__";
const prompt = { hook_event_name: "UserPromptSubmit", prompt: "Napiš úvod." };
const openOf = (chronicleId: string) => ({
  hook_event_name: "PostToolUse",
  tool_name: `${TOOL}open_chronicle`,
  tool_input: { chronicleId },
  tool_response: [{ type: "text", text: "{}" }],
});
const open = openOf("e1");
const close = {
  hook_event_name: "PostToolUse",
  tool_name: `${TOOL}close_chronicle`,
  tool_input: { chronicleId: "e1" },
};
/** A Dalimil tool call as the touch hook sees it. */
const toolCall = (tool: string, toolInput: Record<string, unknown> = {}) => ({
  hook_event_name: "PostToolUse",
  tool_name: `${TOOL}${tool}`,
  tool_input: toolInput,
  tool_response: [{ type: "text", text: "{}" }],
});

describe("plugin hook script", () => {
  it("no marker → no request", () => {
    expect(run("prompt", prompt)).toEqual({ status: 0, stdout: "" });
    expect(run("stop", { hook_event_name: "Stop" }).status).toBe(0);
    expect(run("touch", { hook_event_name: "PostToolUse" }).status).toBe(0);
    expect(calls()).toEqual([]);
  });

  it("open binds and sends the prompt of this turn once", () => {
    run("prompt", prompt);
    expect(run("open", open)).toEqual({ status: 0, stdout: "" });
    expect(existsSync(marker())).toBe(true);
    expect(calls()).toHaveLength(2);
    expect(calls()[0]).toContain("http://localhost:3007/api/claude-code/hooks");
    const text = logText();
    expect(text).toContain("Authorization: Bearer dlm_test");
    expect(text).toContain("open_chronicle");
    expect(text).toContain("Napiš úvod.");
    // The token is not on the command line (visible to other processes).
    expect(calls().join("\n")).not.toContain("dlm_test");

    // Opening again in a live session does not send the prompt again.
    run("open", open);
    expect(calls()).toHaveLength(3);
  });

  it("sends prompts of a bound session and prints the answer", () => {
    run("open", open);
    const result = run("prompt", prompt);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
        additionalContext: "x",
      },
    });
    run("stop", { hook_event_name: "Stop", last_assistant_message: "Hotovo." });
    expect(calls()).toHaveLength(3);
  });

  const resume = { hook_event_name: "SessionStart", source: "resume" };
  const resumeHint = (stdout: string) =>
    JSON.parse(stdout).hookSpecificOutput as {
      hookEventName: string;
      additionalContext: string;
    };

  it("resume ends the binding and tells Claude", () => {
    run("open", open);
    const result = run("resume", resume);
    expect(resumeHint(result.stdout)).toMatchObject({
      hookEventName: "SessionStart",
      additionalContext: expect.stringContaining("open_chronicle"),
    });
    expect(existsSync(marker())).toBe(false);
    run("prompt", prompt);
    expect(calls()).toHaveLength(1);
  });

  it("a session resumed after it ended hears that recording stopped", () => {
    run("open", open);
    run("end", { hook_event_name: "SessionEnd", reason: "other" });
    const result = run("resume", resume);
    expect(resumeHint(result.stdout).additionalContext).toContain(
      "open_chronicle",
    );
    expect(readdirSync(sessions())).toEqual([]);
    expect(calls()).toHaveLength(1);
  });

  it("a resumed session that never opened a chronicle hears nothing", () => {
    run("prompt", prompt);
    run("end", { hook_event_name: "SessionEnd", reason: "other" });
    expect(run("resume", resume)).toEqual({ status: 0, stdout: "" });
  });

  it("close ends the binding and tells the app", () => {
    run("open", open);
    run("close", close);
    expect(existsSync(marker())).toBe(false);
    expect(calls()).toHaveLength(2);
    run("prompt", prompt);
    expect(calls()).toHaveLength(2);
  });

  it("close of a session without a binding sends nothing", () => {
    expect(run("close", close)).toEqual({ status: 0, stdout: "" });
    expect(calls()).toEqual([]);
  });

  it("close of an expired binding still tells the app", () => {
    run("open", open);
    ageMarker(180);
    run("close", close);
    expect(existsSync(marker())).toBe(false);
    expect(calls()).toHaveLength(2);
  });

  it("a bind the app refused leaves no binding behind", () => {
    run("prompt", prompt);
    run("open", open, { STUB_FAIL: "1" });
    expect(existsSync(marker())).toBe(false);
    // Only the bind was tried; the prompt waits for a working bind.
    expect(calls()).toHaveLength(1);
    run("prompt", prompt);
    run("stop", { hook_event_name: "Stop", last_assistant_message: "x" });
    run("close", close);
    expect(calls()).toHaveLength(1);
  });

  it("a refused bind does not refresh a live binding", () => {
    run("open", open);
    ageMarker(100);
    run("open", open, { STUB_FAIL: "1" });
    expect(Date.now() - statSync(marker()).mtimeMs).toBeGreaterThan(
      90 * 60 * 1000,
    );
  });

  it("an expired marker sends nothing", () => {
    run("open", open);
    ageMarker(180);
    run("touch", toolCall("write_section", { chronicleId: "e1" }));
    run("prompt", prompt);
    run("stop", { hook_event_name: "Stop", last_assistant_message: "x" });
    expect(calls()).toHaveLength(1);
  });

  it("a Dalimil tool call on the bound chronicle keeps the binding alive", () => {
    run("open", open);
    ageMarker(100);
    run("touch", toolCall("write_section", { chronicleId: "e1" }));
    expect(Date.now() - statSync(marker()).mtimeMs).toBeLessThan(60_000);
  });

  it("a call that names no chronicle, or another one, does not (like the app)", () => {
    run("open", open);
    ageMarker(100);
    run("touch", toolCall("list_chronicles"));
    run("touch", toolCall("read_chronicle", { chronicleId: "e2" }));
    expect(Date.now() - statSync(marker()).mtimeMs).toBeGreaterThan(
      90 * 60 * 1000,
    );
  });

  it("a chronicle id in the tool's answer does not count", () => {
    run("open", open);
    ageMarker(100);
    run("touch", {
      ...toolCall("list_chronicles"),
      tool_response: { chronicleId: "e1" },
    });
    expect(Date.now() - statSync(marker()).mtimeMs).toBeGreaterThan(
      90 * 60 * 1000,
    );
  });

  it("opening another chronicle binds it and sends this turn's prompt to it", () => {
    run("prompt", prompt);
    run("open", open);
    expect(calls()).toHaveLength(2);
    run("open", openOf("e2"));
    expect(calls()).toHaveLength(4);
    const bodies = logText()
      .split("\n")
      .filter((l) => l.startsWith("BODY "));
    expect(bodies[2]).toContain('"chronicleId":"e2"');
    expect(bodies[3]).toContain("Napiš úvod.");
    expect(readFileSync(marker(), "utf8").trim()).toBe("e2");
    // From now on a call on the new chronicle keeps the binding alive.
    ageMarker(100);
    run("touch", toolCall("write_section", { chronicleId: "e2" }));
    expect(Date.now() - statSync(marker()).mtimeMs).toBeLessThan(60_000);
  });

  it("tells Claude when the binding expired", () => {
    run("open", open);
    ageMarker(180);
    const result = run(
      "touch",
      toolCall("read_chronicle", { chronicleId: "e1" }),
    );
    expect(result.status).toBe(0);
    const output = JSON.parse(result.stdout);
    expect(output.hookSpecificOutput.hookEventName).toBe("PostToolUse");
    expect(output.hookSpecificOutput.additionalContext).toContain(
      "no longer being recorded",
    );
    expect(output.hookSpecificOutput.additionalContext).toContain(
      "open_chronicle",
    );
    // Locally, without asking the app.
    expect(calls()).toHaveLength(1);
  });

  it("says nothing about expiry while the binding is live", () => {
    run("open", open);
    const result = run(
      "touch",
      toolCall("read_chronicle", { chronicleId: "e1" }),
    );
    expect(result).toEqual({ status: 0, stdout: "" });
  });

  it("says nothing to a session that never opened a chronicle", () => {
    const result = run("touch", toolCall("list_chronicles"));
    expect(result).toEqual({ status: 0, stdout: "" });
    expect(calls()).toEqual([]);
  });

  it("says nothing about expiry for open_chronicle and close_chronicle", () => {
    run("open", open);
    ageMarker(180);
    expect(run("touch", open).stdout).toBe("");
    expect(run("touch", close).stdout).toBe("");
  });

  it("each hook's requests fit within the hook's time limit", () => {
    const hooks = JSON.parse(
      readFileSync(join(PLUGIN, "hooks/hooks.json"), "utf8"),
    ).hooks as Record<
      string,
      Array<{ hooks: Array<{ command: string; timeout: number }> }>
    >;
    const limit: Record<string, number> = {};
    for (const entries of Object.values(hooks)) {
      for (const entry of entries) {
        for (const h of entry.hooks) {
          limit[h.command.split(" ").at(-1)!] = h.timeout;
        }
      }
    }
    const spent = (mode: string, input: Record<string, unknown>) => {
      const before = maxTimes().length;
      run(mode, input);
      const times = maxTimes().slice(before);
      expect(times.length).toBeGreaterThan(0);
      return times.reduce((sum, t) => sum + t, 0);
    };
    run("prompt", prompt);
    // open sends the bind and this turn's prompt.
    expect(spent("open", open)).toBeLessThan(limit.open);
    expect(calls()).toHaveLength(2);
    expect(spent("prompt", prompt)).toBeLessThan(limit.prompt);
    expect(
      spent("stop", { hook_event_name: "Stop", last_assistant_message: "x" }),
    ).toBeLessThan(limit.stop);
    expect(spent("close", close)).toBeLessThan(limit.close);
    // An unreachable app gives up quickly.
    for (const c of calls()) expect(c).toContain("--connect-timeout 3 ");
  });

  it("keeps its files private to the user", () => {
    run("prompt", prompt);
    run("open", open);
    expect(statSync(sessions()).mode & 0o777).toBe(0o700);
    expect(statSync(marker()).mode & 0o777).toBe(0o600);
    expect(statSync(savedPrompt()).mode & 0o777).toBe(0o600);
  });

  it("the end of the session removes its files without a request", () => {
    run("prompt", prompt);
    run("open", open);
    expect(
      run("end", { hook_event_name: "SessionEnd", reason: "other" }),
    ).toEqual({ status: 0, stdout: "" });
    expect(existsSync(marker())).toBe(false);
    expect(existsSync(savedPrompt())).toBe(false);
    // Only a note for a later resume stays.
    expect(readdirSync(sessions())).toEqual(["s-1.ended"]);
    expect(calls()).toHaveLength(2);
  });

  it("a prompt clears files of sessions idle for over a week", () => {
    run("prompt", prompt);
    const file = (name: string, daysAgo: number) => {
      const path = join(sessions(), name);
      writeFileSync(path, "e1\n");
      const then = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
      utimesSync(path, then, then);
    };
    file("old.live", 9);
    file("old.prompt.json", 9);
    // Expired, but recent enough to tell Claude it expired.
    file("recent.live", 6);
    run("prompt", { ...prompt, session_id: "s-2" });
    expect(readdirSync(sessions()).sort()).toEqual([
      "recent.live",
      "s-1.prompt.json",
      "s-2.prompt.json",
    ]);
  });

  it("close is not undone by a touch hook running at the same time", async () => {
    const runAsync = (mode: string, input: Record<string, unknown>) =>
      new Promise<void>((done) => {
        const child = spawn("sh", [HOOK, mode], {
          env: {
            PATH: `${join(dir, "bin")}:/usr/bin:/bin`,
            HOME: dir,
            NODE_ENV: "test" as const,
            CLAUDE_PLUGIN_DATA: data,
            [TOKEN_VAR]: "dlm_test",
            [URL_VAR]: "http://localhost:3007",
          },
        });
        child.stdin.end(JSON.stringify({ session_id: "s-1", ...input }));
        child.on("close", () => done());
      });
    for (let i = 0; i < 40; i++) {
      run("open", open);
      await Promise.all([runAsync("close", close), runAsync("touch", close)]);
      expect(existsSync(marker())).toBe(false);
    }
  }, 30_000);

  it("prints nothing when the app answers with an error", () => {
    run("open", open);
    const result = run("prompt", prompt, { STUB_FAIL: "1" });
    expect(result).toEqual({ status: 0, stdout: "" });
  });

  it("does nothing without a token or address", () => {
    run("prompt", prompt, { [TOKEN_VAR]: "" });
    expect(run("open", open, { [TOKEN_VAR]: "" }).status).toBe(0);
    expect(run("prompt", prompt, { [URL_VAR]: "" }).status).toBe(0);
    expect(calls()).toEqual([]);
  });

  it("ignores a session id that is not a plain id", () => {
    expect(run("open", { ...open, session_id: "../../etc" }).status).toBe(0);
    expect(calls()).toEqual([]);
    expect(existsSync(join(dir, "etc.live"))).toBe(false);
  });
});

describe("plugin files", () => {
  const json = (path: string) =>
    JSON.parse(readFileSync(join(PLUGIN, path), "utf8"));

  it("are valid JSON", () => {
    expect(json(".claude-plugin/plugin.json").name).toBe("dalimil");
    expect(json(".mcp.json").mcpServers.dalimil).toBeTruthy();
    const marketplace = JSON.parse(
      readFileSync(
        resolve(PLUGIN, "../.claude-plugin/marketplace.json"),
        "utf8",
      ),
    );
    expect(marketplace.plugins[0].source).toBe("./claude-code-plugin");
  });

  it("clean up when the session ends", () => {
    const end = json("hooks/hooks.json").hooks.SessionEnd;
    expect(end[0].hooks[0].command).toMatch(/hook\.sh" end$/);
  });

  it("match only the Dalimil tools after a tool call", () => {
    const hooks = json("hooks/hooks.json").hooks;
    for (const entry of hooks.PostToolUse) {
      expect(entry.matcher.startsWith("mcp__plugin_dalimil_dalimil__")).toBe(
        true,
      );
    }
  });
});
