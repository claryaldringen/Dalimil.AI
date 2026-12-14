import { Editor, type AnyExtension } from "@tiptap/core";
import { Placeholder } from "@tiptap/extensions";
import { chronicleMarkdownExtensions } from "@/lib/chronicle-markdown";

/**
 * What the chronicle editor understands: the chronicle's Markdown
 * (`chronicleMarkdownExtensions`, shared with the exports) and a placeholder.
 */
export function chronicleExtensions(placeholder?: string): AnyExtension[] {
  return [
    ...chronicleMarkdownExtensions(),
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
