import { describe, it, expect } from "vitest";
import { isPrivateUrl } from "../url-safety";

describe("isPrivateUrl", () => {
  it.each([
    "http://localhost/",
    "http://127.0.0.1/",
    "http://127.1.2.3/",
    "http://0.0.0.0/",
    "http://10.0.0.5/",
    "http://172.16.0.1/",
    "http://192.168.1.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/",
    "http://[fd00::1]/",
    "http://[fe80::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://metadata.google.internal/",
    "file:///etc/passwd",
    "ftp://example.com/",
    "not a url",
  ])("refuses %s", (url) => {
    expect(isPrivateUrl(url)).toBe(true);
  });

  it.each([
    "https://www.obec-lhota.cz/zpravodaj",
    "http://example.com/",
    "https://172.32.0.1/",
  ])("allows %s", (url) => {
    expect(isPrivateUrl(url)).toBe(false);
  });
});
