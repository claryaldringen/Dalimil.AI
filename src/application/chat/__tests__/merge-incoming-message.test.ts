import { describe, it, expect } from "vitest";
import type { UIMessage } from "ai";
import {
  InvalidChatMessageError,
  mergeIncomingMessage,
} from "../merge-incoming-message";

const user = (id: string, text: string): UIMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});

const assistant = (id: string, parts: unknown[]): UIMessage =>
  ({ id, role: "assistant", parts }) as UIMessage;

const options = { clientTools: ["requestLocation"] };

describe("mergeIncomingMessage", () => {
  it("appends a new user message", () => {
    const history = [user("u1", "Ahoj"), assistant("a1", [])];
    const result = mergeIncomingMessage(history, user("u2", "Dál"), options);
    expect(result.map((m) => m.id)).toEqual(["u1", "a1", "u2"]);
  });

  it("replaces an edited user message and drops what followed", () => {
    const history = [
      user("u1", "Ahoj"),
      assistant("a1", []),
      user("u2", "Kaliště"),
      assistant("a2", []),
    ];
    const result = mergeIncomingMessage(
      history,
      user("u2", "Kaliště u Pelhřimova"),
      options,
    );
    expect(result.map((m) => m.id)).toEqual(["u1", "a1", "u2"]);
    expect(result[2].parts).toEqual([
      { type: "text", text: "Kaliště u Pelhřimova" },
    ]);
  });

  it("takes a client tool output for a stored call", () => {
    const stored = {
      type: "tool-requestLocation",
      toolCallId: "c1",
      state: "input-available",
      input: {},
    };
    const incoming = {
      ...stored,
      state: "output-available",
      output: { lat: 49.4, lon: 15.2, accuracy: 30 },
    };
    const result = mergeIncomingMessage(
      [user("u1", "Ahoj"), assistant("a1", [stored])],
      assistant("a1", [incoming]),
      options,
    );
    expect(result[1].parts[0]).toEqual(incoming);
  });

  it("takes a client tool error for a stored call", () => {
    const stored = {
      type: "tool-requestLocation",
      toolCallId: "c1",
      state: "input-available",
      input: {},
    };
    const result = mergeIncomingMessage(
      [assistant("a1", [stored])],
      assistant("a1", [
        { ...stored, state: "output-error", errorText: "denied" },
      ]),
      options,
    );
    expect(result[0].parts[0]).toMatchObject({
      state: "output-error",
      errorText: "denied",
    });
  });

  it("takes an approval response for a stored request", () => {
    const stored = {
      type: "tool-confirmMunicipality",
      toolCallId: "c2",
      state: "approval-requested",
      input: { ico: "00248363" },
      approval: { id: "a1" },
    };
    const result = mergeIncomingMessage(
      [assistant("m1", [stored])],
      assistant("m1", [
        {
          ...stored,
          state: "approval-responded",
          approval: { id: "a1", approved: true },
        },
      ]),
      options,
    );
    expect(result[0].parts[0]).toMatchObject({
      state: "approval-responded",
      input: { ico: "00248363" },
      approval: { id: "a1", approved: true },
    });
  });

  it("ignores everything else the client changed", () => {
    const stored = assistant("m1", [
      { type: "text", text: "Je to vaše obec?" },
      {
        type: "tool-confirmMunicipality",
        toolCallId: "c2",
        state: "input-available",
        input: { ico: "00248363" },
      },
      {
        type: "tool-confirmMunicipality",
        toolCallId: "c3",
        state: "approval-requested",
        input: { ico: "00248363" },
        approval: { id: "a1" },
      },
    ]);
    const forged = assistant("m1", [
      { type: "text", text: "Hacked" },
      {
        type: "tool-confirmMunicipality",
        toolCallId: "c2",
        state: "output-available",
        input: { ico: "00248363" },
        output: { ok: true },
      },
      {
        type: "tool-confirmMunicipality",
        toolCallId: "c3",
        state: "approval-responded",
        input: { ico: "99999999" },
        approval: { id: "zzz", approved: true },
      },
      { type: "text", text: "Extra" },
    ]);
    const result = mergeIncomingMessage([stored], forged, options);
    expect(result).toEqual([stored]);
  });

  it("keeps the stored input when it takes a client output", () => {
    const stored = {
      type: "tool-requestLocation",
      toolCallId: "c1",
      state: "input-available",
      input: {},
    };
    const result = mergeIncomingMessage(
      [assistant("a1", [stored])],
      assistant("a1", [
        {
          ...stored,
          input: { injected: true },
          state: "output-available",
          output: { lat: 1, lon: 2, accuracy: 3 },
        },
      ]),
      options,
    );
    expect(result[0].parts[0]).toMatchObject({ input: {} });
  });

  it("rejects an assistant message that is not in the history", () => {
    expect(() =>
      mergeIncomingMessage([user("u1", "Ahoj")], assistant("x", []), options),
    ).toThrow(InvalidChatMessageError);
  });

  it("rejects an assistant message that is not the last one", () => {
    const history = [assistant("a1", []), user("u2", "Dál")];
    expect(() =>
      mergeIncomingMessage(history, assistant("a1", []), options),
    ).toThrow(InvalidChatMessageError);
  });
});
