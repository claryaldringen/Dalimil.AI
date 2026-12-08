import { describe, it, expect } from "vitest";
import {
  inviteTokenOf,
  loginUrlFor,
  safeCallbackUrl,
} from "../sign-in-redirect";

describe("sign-in redirects", () => {
  it("sends a signed-out visitor to sign in and back where they were going", () => {
    expect(loginUrlFor("/invite/abc123", "")).toBe(
      "/login?callbackUrl=%2Finvite%2Fabc123",
    );
    expect(loginUrlFor("/chronicle/e1", "?x=1")).toBe(
      "/login?callbackUrl=%2Fchronicle%2Fe1%3Fx%3D1",
    );
    expect(loginUrlFor("/", "")).toBe("/login");
  });

  it("returns only within the app", () => {
    expect(safeCallbackUrl("/invite/abc123")).toBe("/invite/abc123");
    for (const bad of [
      null,
      "",
      "//evil.example",
      "/\\evil.example",
      "https://evil.example/",
      "javascript:alert(1)",
      "/\t/evil.example",
      "/\n/evil.example",
      "/\r/evil.example",
    ]) {
      expect(safeCallbackUrl(bad)).toBe("/");
    }
  });

  it("keeps the path, query and hash of an in-app callback", () => {
    expect(safeCallbackUrl("/chronicle/e1?x=1#end")).toBe(
      "/chronicle/e1?x=1#end",
    );
  });

  it("finds the invitation a sign-in comes back to", () => {
    expect(inviteTokenOf("/invite/abc123")).toBe("abc123");
    expect(inviteTokenOf("/chronicle/e1")).toBeNull();
    expect(inviteTokenOf(null)).toBeNull();
  });
});
