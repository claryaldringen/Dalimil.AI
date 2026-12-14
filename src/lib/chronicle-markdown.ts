import type { AnyExtension, JSONContent } from "@tiptap/core";
import { TableKit } from "@tiptap/extension-table";
import { Markdown, MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";

/**
 * What the chronicle's Markdown can hold: the editor's nodes and marks, so
 * everything here reads from and writes back to Markdown; underline has no
 * Markdown form and stays out.
 */
export function chronicleMarkdownExtensions(): AnyExtension[] {
  return [
    StarterKit.configure({
      underline: false,
      link: { openOnClick: false },
    }),
    TableKit.configure({ table: { resizable: false } }),
    Markdown,
  ];
}

let manager: MarkdownManager | null = null;

/**
 * The chronicle's Markdown as the editor reads it (Tiptap JSON), without an
 * editor or a browser – for exports, which then show what the user saw.
 */
export function parseChronicleMarkdown(markdown: string): JSONContent {
  manager ??= new MarkdownManager({
    extensions: chronicleMarkdownExtensions(),
  });
  return manager.parse(markdown);
}
