import { describe, it, expect } from "vitest";
import type { UIMessage } from "ai";
import { isPaymentRequired, lastPaymentRequired } from "../chronicle-chat";

const refused = {
  paymentRequired: true,
  reason: "unpaid",
  priceHaler: 19900,
};

function reply(parts: unknown[]): UIMessage {
  return { id: "a1", role: "assistant", parts } as UIMessage;
}

const tool = (name: string, id: string, output: unknown) => ({
  type: `tool-${name}`,
  toolCallId: id,
  state: "output-available",
  input: {},
  output,
});

describe("isPaymentRequired", () => {
  it("knows a refused writing tool's result", () => {
    expect(isPaymentRequired(refused)).toBe(true);
    expect(isPaymentRequired({ ...refused, reason: "exhausted" })).toBe(true);
  });

  it("does not take anything else for one", () => {
    expect(isPaymentRequired({ ok: true })).toBe(false);
    expect(isPaymentRequired({ ...refused, reason: "other" })).toBe(false);
    expect(isPaymentRequired({ ...refused, priceHaler: "199" })).toBe(false);
    expect(isPaymentRequired(null)).toBe(false);
  });
});

describe("lastPaymentRequired", () => {
  const asked: UIMessage = {
    id: "u1",
    role: "user",
    parts: [{ type: "text", text: "Napiš kroniku." }],
  };

  it("gives the payment a turn ended on", () => {
    const messages = [
      asked,
      reply([
        tool("getSources", "t1", { ok: true }),
        tool("writeChronicle", "t2", refused),
        { type: "text", text: "Kronika je připravená, psaní je placené." },
      ]),
    ];
    expect(lastPaymentRequired(messages)).toEqual({
      ...refused,
      toolCallId: "t2",
    });
  });

  it("looks past a question card after it", () => {
    const messages = [
      asked,
      reply([
        tool("writeSection", "t1", { ...refused, reason: "exhausted" }),
        {
          type: "tool-offerChoices",
          toolCallId: "t2",
          state: "input-available",
          input: { options: [{ id: "a", label: "Ano" }] },
        },
      ]),
    ];
    expect(lastPaymentRequired(messages)?.reason).toBe("exhausted");
  });

  it("is null when the turn went on with another tool or a new message", () => {
    expect(
      lastPaymentRequired([
        asked,
        reply([
          tool("writeChronicle", "t1", refused),
          tool("setChapters", "t2", { ok: true }),
        ]),
      ]),
    ).toBeNull();
    expect(
      lastPaymentRequired([
        reply([tool("writeChronicle", "t1", refused)]),
        asked,
      ]),
    ).toBeNull();
    expect(lastPaymentRequired([])).toBeNull();
  });
});
