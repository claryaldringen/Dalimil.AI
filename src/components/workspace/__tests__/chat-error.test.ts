import { describe, it, expect } from "vitest";
import {
  chatErrorText,
  CHAT_ERROR_FALLBACK,
  turnMayRunOn,
} from "../chat-error";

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

describe("turnMayRunOn", () => {
  it("knows the server's answer that Dalimil is still answering", () => {
    const error = new Error(
      JSON.stringify({
        error: "Dalimil ještě odpovídá na předchozí zprávu.",
        code: "turn-running",
      }),
    );
    expect(turnMayRunOn(error)).toBe(true);
  });

  it("knows a dropped connection in each browser", () => {
    for (const message of [
      "Failed to fetch",
      "network error",
      "NetworkError when attempting to fetch resource.",
      "Load failed",
    ]) {
      expect(turnMayRunOn(new TypeError(message))).toBe(true);
    }
  });

  it("leaves other errors to be shown", () => {
    expect(turnMayRunOn(new Error(JSON.stringify({ error: "Chyba" })))).toBe(
      false,
    );
    expect(turnMayRunOn(new Error("<html>Bad gateway</html>"))).toBe(false);
    expect(turnMayRunOn(new TypeError("x is not a function"))).toBe(false);
    expect(turnMayRunOn(new Error("Omlouvám se, něco se pokazilo."))).toBe(
      false,
    );
  });
});
