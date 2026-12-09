"use client";

import { useEffect, useRef } from "react";
import {
  EditorContent,
  useEditor,
  useEditorState,
  type ChainedCommands,
  type Editor,
} from "@tiptap/react";
import {
  Bold,
  Heading1,
  Heading2,
  Italic,
  List,
  ListOrdered,
  Redo2,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { chronicleExtensions } from "./chronicle-editor-extensions";

const PLACEHOLDER =
  "Začněte psát, nebo požádejte Dalimila v chatu, ať kroniku napíše.";

/** The page the chronicle is written on: the editor and its read-only view. */
export const PAGE_CLASS =
  "bg-page mx-auto w-full max-w-[44rem] rounded-sm border shadow-[0_1px_2px_rgba(27,36,48,0.06)]";
export const PAGE_TEXT_CLASS =
  "chronicle-page chronicle-rich px-6 py-8 sm:px-10 sm:py-12";

interface ChronicleEditorProps {
  /** The chronicle in Markdown. A new value from outside replaces the text. */
  value: string;
  /** Every change the user makes, as Markdown. */
  onChange: (markdown: string) => void;
  onBlur?: () => void;
}

/** The chronicle as a page the user writes on directly (WYSIWYG). */
export function ChronicleEditor({
  value,
  onChange,
  onBlur,
}: ChronicleEditorProps) {
  // The Markdown the editor holds: set from outside or typed by the user.
  const shown = useRef(value);
  const handlers = useRef({ onChange, onBlur });
  useEffect(() => {
    handlers.current = { onChange, onBlur };
  });

  const editor = useEditor({
    extensions: chronicleExtensions(PLACEHOLDER),
    content: value,
    contentType: "markdown",
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        "aria-label": "Text kroniky",
        "aria-multiline": "true",
        role: "textbox",
        class: `${PAGE_TEXT_CLASS} min-h-[70vh] outline-none`,
      },
    },
    onUpdate: ({ editor }) => {
      // Without the blank lines the serializer leaves after a last heading.
      const markdown = editor.getMarkdown().trimEnd();
      shown.current = markdown;
      handlers.current.onChange(markdown);
    },
    onBlur: () => handlers.current.onBlur?.(),
  });

  useEffect(() => {
    if (!editor || value === shown.current) return;
    shown.current = value;
    editor.commands.setContent(value, {
      contentType: "markdown",
      emitUpdate: false,
    });
  }, [editor, value]);

  return (
    <>
      {editor && <EditorToolbar editor={editor} />}
      <div className={PAGE_CLASS}>
        <EditorContent editor={editor} />
      </div>
    </>
  );
}

interface Tool {
  label: string;
  icon: LucideIcon;
  run: (chain: ChainedCommands) => ChainedCommands;
  active?: boolean;
  disabled?: boolean;
}

function EditorToolbar({ editor }: { editor: Editor }) {
  const state = useEditorState({
    editor,
    selector: ({ editor }) => ({
      chapter: editor.isActive("heading", { level: 1 }),
      subchapter: editor.isActive("heading", { level: 2 }),
      bold: editor.isActive("bold"),
      italic: editor.isActive("italic"),
      bullets: editor.isActive("bulletList"),
      numbers: editor.isActive("orderedList"),
      canUndo: editor.can().undo(),
      canRedo: editor.can().redo(),
    }),
  });

  const groups: Tool[][] = [
    [
      {
        label: "Nadpis kapitoly",
        icon: Heading1,
        active: state.chapter,
        run: (c) => c.toggleHeading({ level: 1 }),
      },
      {
        label: "Podkapitola",
        icon: Heading2,
        active: state.subchapter,
        run: (c) => c.toggleHeading({ level: 2 }),
      },
    ],
    [
      {
        label: "Tučně",
        icon: Bold,
        active: state.bold,
        run: (c) => c.toggleBold(),
      },
      {
        label: "Kurzíva",
        icon: Italic,
        active: state.italic,
        run: (c) => c.toggleItalic(),
      },
    ],
    [
      {
        label: "Odrážky",
        icon: List,
        active: state.bullets,
        run: (c) => c.toggleBulletList(),
      },
      {
        label: "Číslovaný seznam",
        icon: ListOrdered,
        active: state.numbers,
        run: (c) => c.toggleOrderedList(),
      },
    ],
    [
      {
        label: "Zpět",
        icon: Undo2,
        disabled: !state.canUndo,
        run: (c) => c.undo(),
      },
      {
        label: "Znovu",
        icon: Redo2,
        disabled: !state.canRedo,
        run: (c) => c.redo(),
      },
    ],
  ];

  return (
    <div className="sticky top-0 z-10 mx-auto mb-3 w-full max-w-[44rem]">
      <div
        role="toolbar"
        aria-label="Úpravy textu"
        className="bg-background/95 inline-flex items-center gap-0.5 rounded-md border p-0.5 shadow-sm backdrop-blur"
      >
        {groups.map((group, g) => (
          <div key={g} className="flex items-center gap-0.5">
            {g > 0 && <span className="bg-border mx-1 h-5 w-px" />}
            {group.map(({ label, icon: Icon, run, active, disabled }) => (
              <Button
                key={label}
                type="button"
                variant="ghost"
                size="icon-sm"
                title={label}
                aria-label={label}
                aria-pressed={active}
                disabled={disabled}
                className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
                onClick={() => run(editor.chain().focus()).run()}
              >
                <Icon />
              </Button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
