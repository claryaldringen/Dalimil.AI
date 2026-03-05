import { createHash } from "crypto";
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
      const response = await fetch(url, {
        signal: AbortSignal.timeout(10000),
        redirect: "follow",
        headers: {
          "User-Agent": "DalimilAI-Crawler/1.0",
          Accept: "text/html",
        },
      });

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
