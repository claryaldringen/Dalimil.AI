"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import {
  Copy,
  Download,
  Loader2,
  MoreHorizontal,
  PenLine,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { contentVersion } from "@/lib/content-version";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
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

export interface GenerationState {
  steps: string[];
  totalSteps?: number;
  characters: number;
}

interface ChronicleDocumentProps {
  entry: WorkspaceEntry;
  generation: GenerationState | null;
  onEntryChange: (patch: Partial<WorkspaceEntry>) => void;
  onListChanged: () => void;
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

function GenerationProgress({ generation }: { generation: GenerationState }) {
  const recent = generation.steps.slice(-5);
  const words = Math.round(generation.characters / 6);
  const percent =
    generation.totalSteps && generation.totalSteps > 0
      ? Math.min(
          100,
          Math.round((generation.steps.length / generation.totalSteps) * 100),
        )
      : null;

  return (
    <div
      className="bg-page mx-auto mb-4 w-full max-w-[44rem] rounded-lg border px-5 py-4"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-2 font-medium">
        <Loader2 className="text-primary size-4 animate-spin" />
        Dalimil píše kroniku
        {words > 0 && (
          <span className="text-muted-foreground ml-auto text-sm font-normal tabular-nums">
            zatím asi {words.toLocaleString("cs-CZ")} slov
          </span>
        )}
      </div>
      {percent !== null && (
        <div className="bg-muted mt-3 h-1 overflow-hidden rounded-full">
          <div
            className="bg-primary h-full transition-[width] duration-500"
            style={{ width: `${percent}%` }}
          />
        </div>
      )}
      {recent.length > 0 && (
        <ul className="text-muted-foreground mt-3 space-y-1 text-sm">
          {recent.map((step, i) => (
            <li
              key={`${generation.steps.length - recent.length + i}`}
              className={
                i === recent.length - 1 ? "text-foreground" : undefined
              }
            >
              {step}
            </li>
          ))}
        </ul>
      )}
      <p className="text-muted-foreground mt-3 text-xs">
        Psaní trvá několik minut. Nechte tuto stránku otevřenou.
      </p>
    </div>
  );
}

export function ChronicleDocument({
  entry,
  generation,
  onEntryChange,
  onListChanged,
}: ChronicleDocumentProps) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(entry.content);
  const [title, setTitle] = useState(entry.title);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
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

  // Autosave while editing; paused while a conflict waits for the user.
  useEffect(() => {
    if (!editing || conflict || draft === lastSaved.current) return;
    const timer = setTimeout(() => saveContent(draft), 1000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, editing, conflict]);

  // Back in this tab: show text saved elsewhere, unless there are unsaved
  // edits here (those are never replaced silently).
  useEffect(() => {
    const onFocus = async () => {
      if (generation || conflict) return;
      if (editing && draftRef.current !== lastSaved.current) return;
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
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [entry.id, editing, generation, conflict, onEntryChange]);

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

  const finishEditing = async () => {
    // With a conflict the edits stay in the editor until the user decides.
    if (conflict) return;
    if (await saveContent(draft)) setEditing(false);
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

  const deleteChronicle = async () => {
    setDeleting(true);
    try {
      const res = await fetch(`/api/chronicle/entries/${entry.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error();
      setDeleteOpen(false);
      onListChanged();
      router.push("/");
    } catch {
      toast.error("Kroniku se nepodařilo smazat");
    } finally {
      setDeleting(false);
    }
  };

  const generating = generation !== null;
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

        {editing ? (
          <Button size="sm" onClick={finishEditing}>
            Hotovo
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            className="bg-background"
            onClick={() => setEditing(true)}
            disabled={generating}
          >
            <PenLine />
            Upravit text
          </Button>
        )}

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
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => setDeleteOpen(true)}
              className="text-destructive focus:text-destructive"
            >
              <Trash2 />
              Smazat kroniku
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        {generation && <GenerationProgress generation={generation} />}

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

        {editing ? (
          <div className="bg-page mx-auto flex min-h-full w-full max-w-[44rem] flex-col rounded-sm border shadow-[0_1px_2px_rgba(27,36,48,0.06)]">
            <label htmlFor="chronicle-editor" className="sr-only">
              Text kroniky
            </label>
            <textarea
              id="chronicle-editor"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="chronicle-page min-h-[70vh] flex-1 resize-none bg-transparent px-10 py-10 text-[16px] outline-none"
              placeholder="# Úvod&#10;&#10;Začněte psát…"
              autoFocus
            />
            <div className="text-muted-foreground border-t px-4 py-1.5 text-right text-xs">
              {saveState === "saving" && "Ukládám…"}
              {saveState === "saved" && "Uloženo"}
              {saveState === "error" && (
                <span className="text-destructive">
                  Neuloženo – zkontrolujte připojení
                </span>
              )}
              {saveState === "idle" && "Změny se ukládají samy"}
            </div>
          </div>
        ) : empty ? (
          !generating && (
            <div className="mx-auto max-w-[44rem] pt-[14vh] text-center">
              <p className="font-serif text-xl">Stránka je zatím prázdná</p>
              <p className="text-muted-foreground mx-auto mt-2 max-w-sm">
                Požádejte Dalimila v chatu, ať kroniku napíše, nebo začněte psát
                sami.
              </p>
              <Button
                variant="outline"
                className="bg-background mt-5"
                onClick={() => setEditing(true)}
              >
                <PenLine />
                Začít psát
              </Button>
            </div>
          )
        ) : (
          <article
            className={`bg-page chronicle-page mx-auto w-full max-w-[44rem] rounded-sm border px-10 py-12 shadow-[0_1px_2px_rgba(27,36,48,0.06)] transition-opacity ${generating ? "opacity-50" : ""}`}
          >
            <Markdown remarkPlugins={[remarkGfm]}>{draft}</Markdown>
          </article>
        )}
      </div>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Smazat kroniku?</DialogTitle>
            <DialogDescription>
              Smaže se text kroniky „{entry.title}“ i rozhovor s Dalimilem.
              Podklady zůstanou zachované. Tento krok nejde vrátit.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleteOpen(false)}>
              Ponechat
            </Button>
            <Button
              variant="destructive"
              onClick={deleteChronicle}
              disabled={deleting}
            >
              {deleting && <Loader2 className="animate-spin" />}
              Smazat kroniku
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
