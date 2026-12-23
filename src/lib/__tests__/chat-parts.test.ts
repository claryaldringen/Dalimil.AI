import { describe, it, expect } from "vitest";
import type { UIMessage } from "ai";
import { hasTrigger, isHiddenMessage, type ChatTrigger } from "../chat-parts";

const trigger = (id: string, data: ChatTrigger): UIMessage => ({
  id,
  role: "user",
  parts: [{ type: "data-trigger", data }],
});

describe("hasTrigger", () => {
  it("finds the payment-received trigger among the messages", () => {
    const messages: UIMessage[] = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Napiš ji." }] },
      trigger("t1", { kind: "payment-received" }),
    ];
    expect(hasTrigger(messages, "payment-received")).toBe(true);
    expect(hasTrigger(messages, "website-read")).toBe(false);
    expect(hasTrigger(messages.slice(0, 1), "payment-received")).toBe(false);
  });

  it("keeps the payment-received trigger hidden", () => {
    expect(isHiddenMessage(trigger("t1", { kind: "payment-received" }))).toBe(
      true,
    );
  });
});
