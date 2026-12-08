import { createHash } from "crypto";
import { isPrivateUrl } from "@/lib/url-safety";
import type {
  CrawlerService,
  CrawlPageResult,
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

      return {
        html,
        contentHash,
        title,
        links,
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
    return match ? match[1].trim() : null;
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

        const resolved = new URL(rawHref, currentUrl);

        // Only follow same-origin links
        if (resolved.origin !== baseOrigin) continue;

        // Skip binary files
        const path = resolved.pathname.toLowerCase();
        if (BINARY_EXTENSIONS.some((ext) => path.endsWith(ext))) continue;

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
