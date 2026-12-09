import { describe, it, expect } from "vitest";
import type { UIMessage } from "ai";
import {
  replyStoppedAfterStep,
  shouldSendAutomatically,
} from "../chat-continuation";

const CLIENT = ["requestLocation"] as const;

function assistant(...parts: unknown[]): UIMessage[] {
  return [
    { id: "u", role: "user", parts: [{ type: "text", text: "Ahoj" }] },
    { id: "a", role: "assistant", parts: parts as UIMessage["parts"] },
  ];
}

const step = { type: "step-start" };

describe("shouldSendAutomatically", () => {
  it("continues after the browser answered a client tool", () => {
    const messages = assistant(step, {
      type: "tool-requestLocation",
      toolCallId: "c1",
      state: "output-available",
      input: {},
      output: { lat: 49, lon: 15, accuracy: 20 },
    });
    expect(shouldSendAutomatically(messages, CLIENT)).toBe(true);
  });

  it("waits while the client tool is still running", () => {
    const messages = assistant(step, {
      type: "tool-requestLocation",
      toolCallId: "c1",
      state: "input-available",
      input: {},
    });
    expect(shouldSendAutomatically(messages, CLIENT)).toBe(false);
  });

  it("does not continue a turn that ended on a server tool", () => {
    // E.g. the server stopped at its step limit right after a tool call.
    const messages = assistant(step, {
      type: "tool-searchMunicipality",
      toolCallId: "c2",
      state: "output-available",
      input: { name: "Kaliště" },
      output: { ok: true, candidates: [] },
    });
    expect(shouldSendAutomatically(messages, CLIENT)).toBe(false);
  });

  it("continues after the user answered an approval", () => {
    const messages = assistant(step, {
      type: "tool-confirmMunicipality",
      toolCallId: "c3",
      state: "approval-responded",
      input: { ico: "00248363", name: "Kaliště", district: "Pelhřimov" },
      approval: { id: "ap1", approved: true },
    });
    expect(shouldSendAutomatically(messages, CLIENT)).toBe(true);
  });

  it("does not continue once the approved tool has run", () => {
    const messages = assistant(step, {
      type: "tool-confirmMunicipality",
      toolCallId: "c3",
      state: "output-available",
      input: { ico: "00248363", name: "Kaliště", district: "Pelhřimov" },
      approval: { id: "ap1", approved: true },
      output: { ok: true },
    });
    expect(shouldSendAutomatically(messages, CLIENT)).toBe(false);
  });
});

describe("replyStoppedAfterStep", () => {
  const search = {
    type: "tool-searchMaterials",
    toolCallId: "s1",
    state: "output-available",
    input: { query: "revitalizace" },
    output: { ok: true, total: 2, hits: [] },
  };
  const text = (t: string) => ({ type: "text", text: t, state: "done" });

  it("notices a reply that ended on a server tool without a word after it", () => {
    const messages = assistant(step, text("Prohledám podklady."), search);
    expect(replyStoppedAfterStep(messages, CLIENT)).toBe(true);
  });

  it("does not flag a reply that says something after its tools", () => {
    const messages = assistant(
      step,
      text("Prohledám podklady."),
      search,
      step,
      text("Kdy se revitalizace dělala?"),
    );
    expect(replyStoppedAfterStep(messages, CLIENT)).toBe(false);
  });

  it("leaves a client tool to the browser", () => {
    const messages = assistant(step, {
      type: "tool-requestLocation",
      toolCallId: "c1",
      state: "output-available",
      input: {},
      output: { lat: 49, lon: 15, accuracy: 20 },
    });
    expect(replyStoppedAfterStep(messages, CLIENT)).toBe(false);
  });

  it("leaves a tool waiting for the user's approval", () => {
    const messages = assistant(step, {
      type: "tool-confirmMunicipality",
      toolCallId: "c3",
      state: "approval-requested",
      input: { ico: "00248363" },
      approval: { id: "ap1" },
    });
    expect(replyStoppedAfterStep(messages, CLIENT)).toBe(false);
  });

  it("leaves a reply from Claude Code alone", () => {
    const [user, reply] = assistant(step, search);
    expect(
      replyStoppedAfterStep(
        [user, { ...reply, metadata: { source: "claude-code" } }],
        CLIENT,
      ),
    ).toBe(false);
  });

  it("does not flag a conversation that ends with the user", () => {
    expect(
      replyStoppedAfterStep(assistant(step, search).slice(0, 1), CLIENT),
    ).toBe(false);
  });
});
