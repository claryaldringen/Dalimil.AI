"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Copy, Download, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { contentVersion } from "@/lib/content-version";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ENTRY_STATUS_LABELS,
  ENTRY_STATUS_ORDER,
  type EntryStatus,
} from "./entry-status";
import { ChronicleEditor } from "./chronicle-editor";
import { ChronicleLiveText, GenerationStatus } from "./chronicle-live-text";
import type { GenerationState } from "./generation-state";

export interface WorkspaceEntry {
  id: string;
  title: string;
  content: string;
  year: number;
  period: string | null;
  status: EntryStatus;
  /** The municipality the chronicle belongs to (where attachments go). */
  municipalityId?: string;
}

interface ChronicleDocumentProps {
  entry: WorkspaceEntry;
  generation: GenerationState | null;
  onEntryChange: (patch: Partial<WorkspaceEntry>) => void;
  onListChanged: () => void;
  /**
   * Bumped when the text may have been saved elsewhere meanwhile (a turn
   * the chat waited for has ended, and its changes never reached this
   * page): load it as on focus.
   */
  textChangedElsewhere?: number;
}

type SaveState = "idle" | "saving" | "saved" | "error";

/** The text was changed elsewhere since this tab last saved it. */
class ContentConflictError extends Error {
  constructor(readonly serverContent: string) {
    super("content conflict");
  }
}

async function patchEntry(id: string, body: Record<string, unknown>) {
  const res = await fetch(`/api/chronicle/entries/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status === 409) {
    const data = await res.json().catch(() => null);
    throw new ContentConflictError(data?.entry?.content ?? "");
  }
  if (!res.ok) throw new Error("save failed");
}

export function ChronicleDocument({
  entry,
  generation,
  onEntryChange,
  onListChanged,
  textChangedElsewhere = 0,
}: ChronicleDocumentProps) {
  const [draft, setDraft] = useState(entry.content);
  const [title, setTitle] = useState(entry.title);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const lastSaved = useRef(entry.content);
  // Text saved elsewhere (another tab, Claude Code) while this tab had edits.
  const [conflict, setConflict] = useState<{ serverContent: string } | null>(
    null,
  );
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  });

  // Text changed elsewhere (by the AI): show it, dropping the local copy.
  useEffect(() => {
    if (entry.content !== lastSaved.current) {
      lastSaved.current = entry.content;
      setDraft(entry.content);
    }
  }, [entry.content]);

  useEffect(() => setTitle(entry.title), [entry.title]);

  // Saves run one after another: each one is based on the text the previous
  // one stored, so a slow save never looks like a change made elsewhere.
  const saving = useRef<Promise<boolean>>(Promise.resolve(true));
  const saveContent = (content: string): Promise<boolean> => {
    const next = saving.current.then(() => saveNow(content));
    saving.current = next;
    return next;
  };

  const saveNow = async (content: string): Promise<boolean> => {
    if (content === lastSaved.current) return true;
    setSaveState("saving");
    try {
      await patchEntry(entry.id, {
        content,
        baseVersion: contentVersion(lastSaved.current),
      });
      lastSaved.current = content;
      onEntryChange({ content });
      setSaveState("saved");
      return true;
    } catch (e) {
      if (e instanceof ContentConflictError) {
        setConflict({ serverContent: e.serverContent });
        setSaveState("idle");
      } else {
        setSaveState("error");
      }
      return false;
    }
  };

  // Autosave a second after the last change; paused while a conflict waits
  // for the user.
  useEffect(() => {
    if (conflict || draft === lastSaved.current) return;
    const timer = setTimeout(() => saveContent(draft), 1000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, conflict]);

  // Leaving the page saves at once.
  const saveOnBlur = () => {
    if (!conflict && draftRef.current !== lastSaved.current) {
      void saveContent(draftRef.current);
    }
  };

  // While Dalimil writes, the page follows his text until the user scrolls.
  const following = useRef(true);
  const stopFollowing = () => {
    following.current = false;
  };

  // Show text saved elsewhere, unless there are unsaved edits here (those
  // are never replaced silently; their save then offers the newer text).
  const loadTextSavedElsewhere = useRef(async () => {});
  useEffect(() => {
    loadTextSavedElsewhere.current = async () => {
      if (generation || conflict) return;
      if (draftRef.current !== lastSaved.current) return;
      try {
        const res = await fetch(`/api/chronicle/entries/${entry.id}`);
        if (!res.ok) return;
        const data = await res.json();
        const content: string = data?.entry?.content ?? "";
        if (
          content !== lastSaved.current &&
          draftRef.current === lastSaved.current
        ) {
          onEntryChange({ content });
        }
      } catch {
        // Offline: keep what is shown.
      }
    };
  });

  // Back in this tab.
  useEffect(() => {
    const onFocus = () => void loadTextSavedElsewhere.current();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  // A turn the chat waited for has ended.
  useEffect(() => {
    if (textChangedElsewhere > 0) void loadTextSavedElsewhere.current();
  }, [textChangedElsewhere]);

  const loadServerVersion = () => {
    if (!conflict) return;
    lastSaved.current = conflict.serverContent;
    setDraft(conflict.serverContent);
    onEntryChange({ content: conflict.serverContent });
    setConflict(null);
  };

  const copyDraft = async () => {
    try {
      await navigator.clipboard.writeText(draft);
      toast.success("Zkopírováno");
    } catch {
      toast.error("Text se nepodařilo zkopírovat");
    }
  };

  const saveTitle = async () => {
    const next = title.trim();
    if (!next || next === entry.title) {
      setTitle(entry.title);
      return;
    }
    try {
      await patchEntry(entry.id, { title: next });
      onEntryChange({ title: next });
      onListChanged();
    } catch {
      toast.error("Název se nepodařilo uložit");
      setTitle(entry.title);
    }
  };

  const changeStatus = async (status: EntryStatus) => {
    try {
      await patchEntry(entry.id, { status });
      onEntryChange({ status });
      onListChanged();
    } catch {
      toast.error("Stav se nepodařilo změnit");
    }
  };

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(draft);
      toast.success("Text kroniky je zkopírovaný");
    } catch {
      toast.error("Text se nepodařilo zkopírovat");
    }
  };

  const empty = !draft.trim();
  const exportUrl = (format: string) =>
    `/api/chronicle/entries/${entry.id}/export?format=${format}`;

  return (
    <div className="bg-desk flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2.5">
        <label htmlFor="chronicle-title" className="sr-only">
          Název kroniky
        </label>
        <input
          id="chronicle-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={saveTitle}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              setTitle(entry.title);
              e.currentTarget.blur();
            }
          }}
          className="hover:bg-background/70 focus:bg-background focus:ring-ring/40 min-w-0 flex-1 truncate rounded-md px-2 py-1 font-serif text-lg font-semibold outline-none focus:ring-2"
        />

        <Select
          value={entry.status}
          onValueChange={(v) => changeStatus(v as EntryStatus)}
        >
          <SelectTrigger
            size="sm"
            className="bg-background w-auto"
            aria-label="Stav kroniky"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {ENTRY_STATUS_ORDER.map((s) => (
              <SelectItem key={s} value={s}>
                {ENTRY_STATUS_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <span
          className="text-muted-foreground min-w-[5.5rem] text-right text-xs"
          aria-live="polite"
        >
          {saveState === "saving" && "Ukládám…"}
          {saveState === "saved" && "Uloženo"}
          {saveState === "error" && (
            <span className="text-destructive">
              Neuloženo – zkontrolujte připojení
            </span>
          )}
        </span>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              aria-label="Další možnosti"
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild disabled={empty}>
              <a href={exportUrl("docx")}>
                <Download />
                Stáhnout pro Word
              </a>
            </DropdownMenuItem>
            <DropdownMenuItem asChild disabled={empty}>
              <a href={exportUrl("txt")}>
                <Download />
                Stáhnout jako text
              </a>
            </DropdownMenuItem>
            <DropdownMenuItem asChild disabled={empty}>
              <a href={exportUrl("md")}>
                <Download />
                Stáhnout jako Markdown
              </a>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={copyText} disabled={empty}>
              <Copy />
              Kopírovat text
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <div
        className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 sm:px-8"
        onWheel={stopFollowing}
        onTouchMove={stopFollowing}
      >
        <div className="h-4" />
        {generation && <GenerationStatus generation={generation} />}

        {conflict && (
          <div
            role="alert"
            className="bg-page border-destructive/40 mx-auto mb-4 w-full max-w-[44rem] rounded-lg border px-5 py-4"
          >
            <p>
              Kronika se mezitím změnila jinde, třeba v Claude Code. Vaše úpravy
              zatím nejsou uložené.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" onClick={loadServerVersion}>
                Načíst novou verzi
              </Button>
              <Button size="sm" variant="outline" onClick={copyDraft}>
                Zkopírovat moje úpravy
              </Button>
            </div>
          </div>
        )}

        {generation ? (
          <ChronicleLiveText
            content={entry.content}
            generation={generation}
            followingRef={following}
          />
        ) : (
          <ChronicleEditor
            value={draft}
            onChange={setDraft}
            onBlur={saveOnBlur}
          />
        )}
      </div>
    </div>
  );
}
