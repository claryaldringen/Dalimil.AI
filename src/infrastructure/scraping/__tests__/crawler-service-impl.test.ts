import { describe, it, expect, vi, afterEach } from "vitest";
import { CrawlerServiceImpl } from "../crawler-service-impl";

const html = (body: string) =>
  new Response(`<html><title>T</title><body>${body}</body></html>`, {
    status: 200,
    headers: { "content-type": "text/html" },
  });
const redirect = (to: string) =>
  new Response(null, { status: 302, headers: { location: to } });

afterEach(() => vi.unstubAllGlobals());

describe("CrawlerServiceImpl.fetchPage", () => {
  it("does not fetch a private address", async () => {
    const fetchMock = vi.fn(async () => html("tajné"));
    vi.stubGlobal("fetch", fetchMock);
    const crawler = new CrawlerServiceImpl();
    expect(
      await crawler.fetchPage("http://169.254.169.254/latest", "http://x"),
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not follow a redirect to a private address", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.startsWith("https://www.obec.cz")
        ? redirect("http://127.0.0.1/admin")
        : html("tajné"),
    );
    vi.stubGlobal("fetch", fetchMock);
    const crawler = new CrawlerServiceImpl();
    expect(
      await crawler.fetchPage("https://www.obec.cz/", "https://www.obec.cz/"),
    ).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("follows a public redirect", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url === "https://www.obec.cz/stara"
        ? redirect("/nova")
        : html("Zpravodaj"),
    );
    vi.stubGlobal("fetch", fetchMock);
    const crawler = new CrawlerServiceImpl();
    const page = await crawler.fetchPage(
      "https://www.obec.cz/stara",
      "https://www.obec.cz/",
    );
    expect(page?.html).toContain("Zpravodaj");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "https://www.obec.cz/nova",
      expect.objectContaining({ redirect: "manual" }),
    );
  });
});

describe("CrawlerServiceImpl.fetchFile", () => {
  it("refuses a private address without fetching", async () => {
    const fetchMock = vi.fn(async () => new Response("x"));
    vi.stubGlobal("fetch", fetchMock);
    expect(
      await new CrawlerServiceImpl().fetchFile("http://169.254.169.254/x.pdf"),
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a file over the size limit", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("x", {
            headers: {
              "content-type": "application/pdf",
              "content-length": String(40 * 1024 * 1024),
            },
          }),
      ),
    );
    expect(
      await new CrawlerServiceImpl().fetchFile("https://www.obec.cz/k.pdf"),
    ).toBeNull();
  });

  it("returns the bytes and the type without parameters", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(new Uint8Array([37, 80, 68, 70]), {
            headers: { "content-type": "application/pdf; charset=binary" },
          }),
      ),
    );
    const file = await new CrawlerServiceImpl().fetchFile(
      "https://www.obec.cz/k.pdf",
    );
    expect(file?.mimeType).toBe("application/pdf");
    expect([...file!.buffer]).toEqual([37, 80, 68, 70]);
  });

  it("refuses an error answer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("nenalezeno", { status: 404 })),
    );
    expect(
      await new CrawlerServiceImpl().fetchFile("https://www.obec.cz/k.pdf"),
    ).toBeNull();
  });
});
