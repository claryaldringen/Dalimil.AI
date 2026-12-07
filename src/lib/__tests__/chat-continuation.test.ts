import { describe, it, expect } from "vitest";
import type { UIMessage } from "ai";
import { shouldSendAutomatically } from "../chat-continuation";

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
