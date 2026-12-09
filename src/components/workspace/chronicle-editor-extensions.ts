import { Editor, type AnyExtension } from "@tiptap/core";
import { TableKit } from "@tiptap/extension-table";
import { Placeholder } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";

/**
 * What the chronicle editor understands. The chronicle is stored as Markdown,
 * so everything here must read from and write back to Markdown; underline
 * has no Markdown form and stays out.
 */
export function chronicleExtensions(placeholder?: string): AnyExtension[] {
  return [
    StarterKit.configure({
      underline: false,
      link: { openOnClick: false },
    }),
    TableKit.configure({ table: { resizable: false } }),
    Markdown,
    ...(placeholder ? [Placeholder.configure({ placeholder })] : []),
  ];
}

let renderer: Editor | null = null;

/**
 * Markdown as the editor would show it, for text that cannot be edited (the
 * chapter Dalimil is writing): the same nodes, so nothing jumps once the
 * editor takes over. Browser only; empty on the server.
 */
export function markdownToHtml(markdown: string): string {
  if (typeof window === "undefined" || !markdown.trim()) return "";
  renderer ??= new Editor({ extensions: chronicleExtensions() });
  renderer.commands.setContent(markdown, {
    contentType: "markdown",
    emitUpdate: false,
  });
  return renderer.getHTML();
}
