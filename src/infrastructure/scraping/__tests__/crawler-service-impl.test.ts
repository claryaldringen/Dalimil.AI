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

  it("lists the documents a page links to, with their names", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        html(
          [
            '<a href="/files/zapis-2024-03.pdf">Zápis ze zasedání <b>15. 3. 2024</b></a>',
            '<a href="https://edeska.cz/doc/123/rozpocet.docx">Rozpočet 2024</a>',
            '<a href="/files/Z%C3%A1v%C4%9Bre%C4%8Dn%C3%BD%20%C3%BA%C4%8Det.pdf"><img src="pdf.png"></a>',
            '<a href="/obec/">Obec</a>',
            '<a href="/img/foto.jpg">Foto</a>',
          ].join(" "),
        ),
      ),
    );
    const page = await new CrawlerServiceImpl().fetchPage(
      "https://www.obec.cz/deska/",
      "https://www.obec.cz/",
    );
    expect(page?.documents).toEqual([
      {
        url: "https://www.obec.cz/files/zapis-2024-03.pdf",
        label: "Zápis ze zasedání 15. 3. 2024",
      },
      {
        url: "https://edeska.cz/doc/123/rozpocet.docx",
        label: "Rozpočet 2024",
      },
      {
        url: "https://www.obec.cz/files/Z%C3%A1v%C4%9Bre%C4%8Dn%C3%BD%20%C3%BA%C4%8Det.pdf",
        label: "Závěrečný účet.pdf",
      },
    ]);
    expect(page?.links).toEqual(["https://www.obec.cz/obec/"]);
  });

  it("recognises a document served by a download script", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        html(
          '<a href="/e_download.php?file=data%2Feditor%2F27cs_1.pdf&amp;original=Z%C3%A1pis+ze+zased%C3%A1n%C3%AD+3-2024.pdf">St\u00e1hnout</a> <a href="/e_download.php?file=x.pdf&amp;original=Vyhl%C3%A1%C5%A1ka.pdf"><img src="pdf.png"></a>',
        ),
      ),
    );
    const page = await new CrawlerServiceImpl().fetchPage(
      "https://www.obec.cz/deska/zapis.html",
      "https://www.obec.cz/",
    );
    expect(page?.documents).toEqual([
      {
        url: "https://www.obec.cz/e_download.php?file=data%2Feditor%2F27cs_1.pdf&original=Z%C3%A1pis+ze+zased%C3%A1n%C3%AD+3-2024.pdf",
        label: "Zápis ze zasedání 3-2024.pdf",
      },
      {
        url: "https://www.obec.cz/e_download.php?file=x.pdf&original=Vyhl%C3%A1%C5%A1ka.pdf",
        label: "Vyhláška.pdf",
      },
    ]);
    expect(page?.links).toEqual([]);
  });

  it("names a document by its file when the link says only where it is", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        html(
          [
            '<a href="/e_download.php?file=a.pdf&amp;original=P%C5%99%C3%ADloha%20%C4%8D.%201%20k%201_2024.pdf">Příloha č. 1 - zde k nahlédnutí</a>',
            '<a href="/e_download.php?file=b.pdf&amp;original=Zve%C5%99ejn%C4%9Bn%C3%AD%20SPP.pdf">Vyhlášení OZV - zde k nahlédnutí</a>',
          ].join(" "),
        ),
      ),
    );
    const page = await new CrawlerServiceImpl().fetchPage(
      "https://www.obec.cz/deska/",
      "https://www.obec.cz/",
    );
    expect(page?.documents.map((d) => d.label)).toEqual([
      "Příloha č. 1 k 1_2024.pdf",
      "Vyhlášení OZV – Zveřejnění SPP.pdf",
    ]);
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
