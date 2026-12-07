import { describe, it, expect } from "vitest";
import { chatErrorText, CHAT_ERROR_FALLBACK } from "../chat-error";

describe("chatErrorText", () => {
  it("shows the error the server answered with", () => {
    const error = new Error(
      JSON.stringify({
        error:
          "AI zatím není nastavená. Obraťte se prosím na správce aplikace.",
      }),
    );
    expect(chatErrorText(error)).toBe(
      "AI zatím není nastavená. Obraťte se prosím na správce aplikace.",
    );
  });

  it("shows Dalimil's own apology from a broken stream", () => {
    const error = new Error(
      "Omlouvám se, něco se pokazilo. Zkuste to prosím znovu.",
    );
    expect(chatErrorText(error)).toBe(
      "Omlouvám se, něco se pokazilo. Zkuste to prosím znovu.",
    );
  });

  it("hides technical messages", () => {
    expect(chatErrorText(new Error("Failed to fetch"))).toBe(
      CHAT_ERROR_FALLBACK,
    );
    expect(chatErrorText(new Error('{"message":"x"}'))).toBe(
      CHAT_ERROR_FALLBACK,
    );
  });
});
