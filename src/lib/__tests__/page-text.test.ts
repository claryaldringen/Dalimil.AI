import { describe, expect, it } from "vitest";
import { isBlockedPage, pageText } from "../page-text";

const page = (body: string, title = "Pouť ke sv. Anně | Farnost Račice") =>
  `<!DOCTYPE html><html><head><title>${title}</title>
  <style>p { color: red }</style><script>var menu = "Kontakt";</script>
  </head><body>${body}</body></html>`;

describe("pageText", () => {
  it("keeps what the page says and leaves out its menus and footer", () => {
    const { text } = pageText(
      page(`
        <header><a href="/">Úvod</a><nav><ul><li>Kontakt</li><li>Podcasty</li></ul></nav></header>
        <div class="content">
          <h1>Pouť ke sv. Anně</h1>
          <p>Pouť se konala 26.&nbsp;července 2024 &amp; přišlo 300 lidí.</p>
        </div>
        <aside>Mějte zprávy vždy u sebe</aside>
        <footer>© Farnost Račice</footer>`),
    );
    expect(text).toBe(
      "Pouť ke sv. Anně\nPouť se konala 26. července 2024 & přišlo 300 lidí.",
    );
  });

  it("takes the article when the page marks it", () => {
    const { text } = pageText(
      page(`<div>Přihlásit se</div>
        <main><article><h2>Povodně</h2><p>Voda zaplavila náves.</p></article></main>
        <div>Sdílet na Facebooku</div>`),
    );
    expect(text).toBe("Povodně\nVoda zaplavila náves.");
  });

  it("puts list items and table rows on their own lines", () => {
    const { text } = pageText(
      page(
        `<main><ul><li>Volby do Senátu</li><li>Povodně</li></ul><table><tr><td>Září</td><td>Povodně</td></tr></table></main>`,
      ),
    );
    expect(text).toBe("Volby do Senátu\nPovodně\nZáří Povodně");
  });

  it("gives the page's title", () => {
    expect(pageText(page("<p>x</p>")).title).toBe(
      "Pouť ke sv. Anně | Farnost Račice",
    );
  });
});

describe("isBlockedPage", () => {
  it("recognizes a page that refused to show its content", () => {
    expect(
      isBlockedPage(
        "You are unable to access wikiwand.com\nThis website is using a security service to protect itself from online attacks.",
      ),
    ).toBe(true);
    expect(
      isBlockedPage(
        "Just a moment...\nEnable JavaScript and cookies to continue",
      ),
    ).toBe(true);
  });

  it("lets an ordinary page through", () => {
    expect(isBlockedPage("Pouť se konala 26. července 2024.")).toBe(false);
  });
});
