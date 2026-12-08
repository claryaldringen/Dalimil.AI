import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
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
const marker = () => join(data, "sessions", "s-1.live");

const prompt = { hook_event_name: "UserPromptSubmit", prompt: "Napiš úvod." };
const open = {
  hook_event_name: "PostToolUse",
  tool_name: "mcp__plugin_dalimil_dalimil__open_chronicle",
  tool_input: { chronicleId: "e1" },
};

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

  it("resume ends the binding", () => {
    run("open", open);
    run("resume", { hook_event_name: "SessionStart", source: "resume" });
    expect(existsSync(marker())).toBe(false);
    run("prompt", prompt);
    expect(calls()).toHaveLength(1);
  });

  it("close ends the binding and tells the app", () => {
    run("open", open);
    run("close", {
      hook_event_name: "PostToolUse",
      tool_name: "mcp__plugin_dalimil_dalimil__close_chronicle",
    });
    expect(existsSync(marker())).toBe(false);
    expect(calls()).toHaveLength(2);
    run("prompt", prompt);
    expect(calls()).toHaveLength(2);
  });

  it("an expired marker sends nothing", () => {
    run("open", open);
    const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000);
    utimesSync(marker(), threeHoursAgo, threeHoursAgo);
    run("touch", { hook_event_name: "PostToolUse" });
    run("prompt", prompt);
    run("stop", { hook_event_name: "Stop", last_assistant_message: "x" });
    expect(calls()).toHaveLength(1);
  });

  it("a Dalimil tool call keeps the binding alive", () => {
    run("open", open);
    const earlier = new Date(Date.now() - 100 * 60 * 1000);
    utimesSync(marker(), earlier, earlier);
    run("touch", { hook_event_name: "PostToolUse" });
    expect(Date.now() - statSync(marker()).mtimeMs).toBeLessThan(60_000);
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
    const close = {
      hook_event_name: "PostToolUse",
      tool_name: "mcp__plugin_dalimil_dalimil__close_chronicle",
    };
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

  it("match only the Dalimil tools after a tool call", () => {
    const hooks = json("hooks/hooks.json").hooks;
    for (const entry of hooks.PostToolUse) {
      expect(entry.matcher.startsWith("mcp__plugin_dalimil_dalimil__")).toBe(
        true,
      );
    }
  });
});
