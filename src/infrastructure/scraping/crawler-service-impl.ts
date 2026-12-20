import { decodeEntities } from "@/lib/page-text";
import { createHash } from "crypto";
import { isPrivateUrl } from "@/lib/url-safety";
import type {
  CrawlerService,
  CrawlPageResult,
  WebsiteDocumentLink,
} from "@/domain/services/crawler-service";

const BINARY_EXTENSIONS = [
  ".pdf",
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".svg",
  ".webp",
  ".ico",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
  ".zip",
  ".rar",
  ".mp3",
  ".mp4",
  ".avi",
  ".mov",
  ".wmv",
  ".flv",
  ".css",
  ".js",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
];

/** Documents the app can read (see the document extractor). */
const DOCUMENT_EXTENSIONS = [".pdf", ".docx", ".odt", ".xlsx", ".ods"];

const isDocumentName = (name: string) =>
  DOCUMENT_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext));

/** Query parameters that carry a download's own file name. */
const NAME_PARAMS = ["original", "filename", "name"];

/**
 * The file name of a document link, or null when the link is no document:
 * the last part of the path ("…/zapis-3.pdf"), or – for a download script
 * ("e_download.php?file=…&original=Zápis.pdf") – the name in its query.
 */
function documentName(url: URL): { name: string; fromQuery: boolean } | null {
  const last = url.pathname.split("/").pop() ?? "";
  if (isDocumentName(last)) {
    return { name: decodeURIComponent(last), fromQuery: false };
  }
  const values = [...url.searchParams.entries()]
    .sort(
      ([a], [b]) =>
        Number(NAME_PARAMS.includes(b.toLowerCase())) -
        Number(NAME_PARAMS.includes(a.toLowerCase())),
    )
    .map(([, value]) => value.split("/").pop() ?? "")
    .filter(isDocumentName);
  return values.length ? { name: values[0], fromQuery: true } : null;
}

/** Link words that say where a document is, not what it is. */
const WHERE_WORDS =
  /(?<!\p{L})(zde|sem|k nahlédnutí|ke stažení|stáhnout|stažení|otevřít|soubor|dokument|pdf|docx?)(?!\p{L})/giu;

/**
 * A document's name for people: the link's own words, without "zde k
 * nahlédnutí" and the like, and the file name when those say no more.
 */
function documentLabel(
  text: string,
  file: { name: string; fromQuery: boolean },
) {
  const words = text
    .replace(WHERE_WORDS, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–:,.()]+|[\s\-–:,(]+$/g, "")
    .trim();
  if (!words) return file.name;
  if (!file.fromQuery) return text;
  const lower = file.name.toLowerCase();
  return lower.includes(words.toLowerCase())
    ? file.name
    : `${words} – ${file.name}`;
}

/** An href as written in HTML, with its &amp; turned back into &. */
const unescapeHref = (href: string) => href.replace(/&amp;/g, "&");

const MAX_REDIRECTS = 5;
/** Largest file fetchFile downloads (an older chronicle can be a big PDF). */
export const MAX_FILE_BYTES = 30 * 1024 * 1024;

// Query params that are safe to strip (tracking, sessions, UI state)
const STRIP_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "fbclid",
  "gclid",
  "ref",
  "lang",
  "print",
  "tisk",
]);

export class CrawlerServiceImpl implements CrawlerService {
  async fetchPage(
    url: string,
    baseUrl: string,
  ): Promise<CrawlPageResult | null> {
    try {
      const response = await this.fetchPublic(url);
      if (!response) return null;

      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.includes("text/html")) {
        return null;
      }

      const html = await response.text();
      const contentHash = this.computeHash(html);
      const title = this.extractTitle(html);
      const links = this.extractLinks(html, url, baseUrl);
      const documents = this.extractDocuments(html, url);

      return {
        html,
        contentHash,
        title,
        links,
        documents,
        httpStatus: response.status,
      };
    } catch {
      return null;
    }
  }

  /**
   * Fetches a public address and follows redirects itself, so that no hop
   * reaches a local or private address (the server's own network).
   */
  private async fetchPublic(
    url: string,
    options: { accept: string; timeoutMs: number } = {
      accept: "text/html",
      timeoutMs: 10_000,
    },
  ): Promise<Response | null> {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (isPrivateUrl(current)) return null;
      const response = await fetch(current, {
        signal: AbortSignal.timeout(options.timeoutMs),
        redirect: "manual",
        headers: {
          "User-Agent": "DalimilAI-Crawler/1.0",
          Accept: options.accept,
        },
      });
      const location = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || !location) {
        return response;
      }
      current = new URL(location, current).href;
    }
    return null;
  }

  async fetchFile(
    url: string,
  ): Promise<{ buffer: Buffer; mimeType: string } | null> {
    try {
      const response = await this.fetchPublic(url, {
        accept: "*/*",
        timeoutMs: 60_000,
      });
      if (!response?.ok || !response.body) return null;
      const length = Number(response.headers.get("content-length") ?? 0);
      if (length > MAX_FILE_BYTES) return null;

      const chunks: Uint8Array[] = [];
      let size = 0;
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_FILE_BYTES) {
          await reader.cancel();
          return null;
        }
        chunks.push(value);
      }
      const mimeType = (response.headers.get("content-type") ?? "")
        .split(";")[0]
        .trim()
        .toLowerCase();
      return { buffer: Buffer.concat(chunks), mimeType };
    } catch {
      return null;
    }
  }

  computeHash(content: string): string {
    return createHash("sha256").update(content).digest("hex");
  }

  private extractTitle(html: string): string | null {
    const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    // "Štítecký list &#8211; Město Štíty" is a title with a dash.
    return match
      ? decodeEntities(match[1]).replace(/\s+/g, " ").trim() || null
      : null;
  }

  private extractDocuments(
    html: string,
    currentUrl: string,
  ): WebsiteDocumentLink[] {
    const documents = new Map<string, WebsiteDocumentLink>();
    const anchor = /<a\s+[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let match;
    while ((match = anchor.exec(html)) !== null) {
      try {
        const url = new URL(unescapeHref(match[1]), currentUrl);
        if (url.protocol !== "http:" && url.protocol !== "https:") continue;
        const file = documentName(url);
        if (!file) continue;
        const text = decodeEntities(match[2].replace(/<[^>]*>/g, " "))
          .replace(/\u00a0/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        if (!documents.has(url.href)) {
          documents.set(url.href, {
            url: url.href,
            label: documentLabel(text, file),
          });
        }
      } catch {
        // Invalid URL or file name, skip
      }
    }
    return [...documents.values()];
  }

  private extractLinks(
    html: string,
    currentUrl: string,
    baseUrl: string,
  ): string[] {
    const links = new Set<string>();
    const linkRegex = /<a\s+[^>]*href=["']([^"'#]+)["'][^>]*>/gi;
    const baseOrigin = new URL(baseUrl).origin;
    let match;

    while ((match = linkRegex.exec(html)) !== null) {
      try {
        const rawHref = match[1].split("#")[0];
        if (
          !rawHref ||
          rawHref.startsWith("mailto:") ||
          rawHref.startsWith("tel:") ||
          rawHref.startsWith("javascript:")
        ) {
          continue;
        }

        const resolved = new URL(unescapeHref(rawHref), currentUrl);

        // Only follow same-origin links
        if (resolved.origin !== baseOrigin) continue;

        // Skip binary files and documents (listed by extractDocuments)
        const path = resolved.pathname.toLowerCase();
        if (BINARY_EXTENSIONS.some((ext) => path.endsWith(ext))) continue;
        if (documentName(resolved)) continue;

        // Keep query params but strip tracking/session ones
        const cleanParams = new URLSearchParams();
        resolved.searchParams.forEach((value, key) => {
          if (!STRIP_PARAMS.has(key.toLowerCase())) {
            cleanParams.set(key, value);
          }
        });

        const cleanSearch = cleanParams.toString();
        const normalized =
          resolved.origin +
          resolved.pathname +
          (cleanSearch ? `?${cleanSearch}` : "");

        links.add(normalized);
      } catch {
        // Invalid URL, skip
      }
    }

    return Array.from(links);
  }
}
