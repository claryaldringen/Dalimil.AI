"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import Link from "next/link";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  ArrowLeft,
  Save,
  CheckCircle,
  AlertCircle,
  Download,
  Copy,
  ChevronDown,
  ChevronRight,
  Loader2,
  Pencil,
  Eye,
} from "lucide-react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

type EntryStatus = "draft" | "review" | "approved" | "published";

interface ChronicleEntry {
  id: string;
  municipalityId: string;
  title: string;
  content: string | null;
  year: number;
  period: string | null;
  status: EntryStatus;
  createdBy: string;
  approvedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

const STATUS_VARIANTS: Record<
  EntryStatus,
  "default" | "secondary" | "outline" | "destructive"
> = {
  draft: "secondary",
  review: "default",
  approved: "outline",
  published: "outline",
};

const STATUS_LABELS: Record<EntryStatus, string> = {
  draft: "Koncept",
  review: "K revizi",
  approved: "Schváleno",
  published: "Publikováno",
};

interface GenerationData {
  prompt: string;
  model: string;
  tokensUsed: number;
  durationMs: number;
  createdAt: string;
}

interface ChronicleEntryDetailProps {
  entryId: string;
}

export function ChronicleEntryDetail({ entryId }: ChronicleEntryDetailProps) {
  const [entry, setEntry] = useState<ChronicleEntry | null>(null);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [saveStatus, setSaveStatus] = useState<
    "saved" | "saving" | "error" | "idle"
  >("idle");
  const [copied, setCopied] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [contentView, setContentView] = useState<"edit" | "preview">("preview");
  const [generation, setGeneration] = useState<GenerationData | null>(null);
  const [generationLoading, setGenerationLoading] = useState(false);
  const generationFetched = useRef(false);
  const hasChangesRef = useRef(false);
  const initialLoadRef = useRef(true);

  const fetchEntry = useCallback(async () => {
    try {
      const res = await fetch(`/api/chronicle/entries/${entryId}`);
      if (!res.ok) return;
      const data = await res.json();
      const e = data.entry as ChronicleEntry;
      setEntry(e);
      setTitle(e.title);
      setContent(e.content ?? "");
      initialLoadRef.current = true;
    } catch {
      toast.error("Nepodařilo se načíst záznam");
    } finally {
      setLoading(false);
    }
  }, [entryId]);

  useEffect(() => {
    fetchEntry();
  }, [fetchEntry]);

  // Auto-save debounce — only depends on title/content/entryId (NOT entry)
  useEffect(() => {
    if (initialLoadRef.current) {
      initialLoadRef.current = false;
      return;
    }

    hasChangesRef.current = true;
    const timer = setTimeout(async () => {
      setSaveStatus("saving");
      try {
        const res = await fetch(`/api/chronicle/entries/${entryId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title, content }),
        });
        if (!res.ok) throw new Error("Save failed");
        const data = await res.json();
        setEntry(data.entry);
        hasChangesRef.current = false;
        setSaveStatus("saved");
      } catch {
        setSaveStatus("error");
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [title, content, entryId]);

  const updateStatus = async (newStatus: EntryStatus) => {
    try {
      const res = await fetch(`/api/chronicle/entries/${entryId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus }),
      });
      if (!res.ok) throw new Error("Status update failed");
      const data = await res.json();
      setEntry(data.entry);
    } catch {
      toast.error("Nepodařilo se změnit stav záznamu");
    }
  };

  if (loading) return null;

  if (!entry) {
    return (
      <Card>
        <CardContent className="p-6">
          <p className="text-muted-foreground">Záznam nebyl nalezen.</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Back link and save indicator */}
      <div className="flex items-center justify-between">
        <Link
          href="/chronicle"
          className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm"
        >
          <ArrowLeft className="h-4 w-4" />
          Zpět na kroniku
        </Link>

        <div className="flex items-center gap-2 text-sm">
          {saveStatus === "saving" && (
            <span className="text-muted-foreground flex items-center gap-1">
              <Save className="h-4 w-4" />
              Ukládání...
            </span>
          )}
          {saveStatus === "saved" && (
            <span className="flex items-center gap-1 text-green-600">
              <CheckCircle className="h-4 w-4" />
              Uloženo
            </span>
          )}
          {saveStatus === "error" && (
            <span className="flex items-center gap-1 text-red-600">
              <AlertCircle className="h-4 w-4" />
              Neuloženo
            </span>
          )}
        </div>
      </div>

      {/* Title and status */}
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-4">
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="text-xl font-semibold"
              placeholder="Název záznamu"
            />
            <Badge variant={STATUS_VARIANTS[entry.status]}>
              {STATUS_LABELS[entry.status]}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Year and period */}
          <div className="text-muted-foreground flex gap-4 text-sm">
            <span>
              <strong>Rok:</strong> {entry.year}
            </span>
            {entry.period && (
              <span>
                <strong>Období:</strong> {entry.period}
              </span>
            )}
          </div>

          {/* Export buttons */}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                window.location.href = `/api/chronicle/entries/${entryId}/export?format=docx`;
              }}
            >
              <Download className="mr-1 h-4 w-4" />
              DOCX
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                window.location.href = `/api/chronicle/entries/${entryId}/export?format=txt`;
              }}
            >
              <Download className="mr-1 h-4 w-4" />
              TXT
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                window.location.href = `/api/chronicle/entries/${entryId}/export?format=md`;
              }}
            >
              <Download className="mr-1 h-4 w-4" />
              Markdown
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(content);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                } catch {
                  // Clipboard API not available in this context
                }
              }}
            >
              {copied ? (
                <CheckCircle className="mr-1 h-4 w-4" />
              ) : (
                <Copy className="mr-1 h-4 w-4" />
              )}
              {copied ? "Zkopírováno" : "Kopírovat"}
            </Button>
          </div>

          {/* Status workflow buttons */}
          <div className="flex flex-wrap gap-2">
            {entry.status === "draft" && (
              <Button onClick={() => updateStatus("review")} size="sm">
                Odeslat k revizi
              </Button>
            )}
            {entry.status === "review" && (
              <>
                <Button onClick={() => updateStatus("approved")} size="sm">
                  Schválit
                </Button>
                <Button
                  onClick={() => updateStatus("draft")}
                  size="sm"
                  variant="outline"
                >
                  Vrátit ke konceptu
                </Button>
              </>
            )}
            {entry.status === "approved" && (
              <>
                <Button onClick={() => updateStatus("published")} size="sm">
                  Publikovat
                </Button>
                <Button
                  onClick={() => updateStatus("review")}
                  size="sm"
                  variant="outline"
                >
                  Vrátit k revizi
                </Button>
              </>
            )}
            {entry.status === "published" && (
              <Button
                onClick={() => updateStatus("approved")}
                size="sm"
                variant="outline"
              >
                Zrušit publikaci
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Content */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-medium">Obsah záznamu</h3>
            <div className="flex gap-1 rounded-lg border p-0.5">
              <Button
                variant={contentView === "edit" ? "secondary" : "ghost"}
                size="sm"
                onClick={() => setContentView("edit")}
                className="h-7 gap-1 px-2.5 text-xs"
              >
                <Pencil className="h-3.5 w-3.5" />
                Editace
              </Button>
              <Button
                variant={contentView === "preview" ? "secondary" : "ghost"}
                size="sm"
                onClick={() => setContentView("preview")}
                className="h-7 gap-1 px-2.5 text-xs"
              >
                <Eye className="h-3.5 w-3.5" />
                Náhled
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {contentView === "edit" ? (
            <Textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={20}
              placeholder="Obsah záznamu v kronice..."
              className="resize-y font-mono text-sm"
            />
          ) : (
            <div className="prose prose-sm dark:prose-invert min-h-[20rem] max-w-none rounded-md border p-4">
              {content ? (
                <Markdown remarkPlugins={[remarkGfm]}>{content}</Markdown>
              ) : (
                <p className="text-muted-foreground">Záznam je prázdný.</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Advanced — generation details */}
      <Card>
        <CardHeader>
          <button
            type="button"
            onClick={async () => {
              const next = !showAdvanced;
              setShowAdvanced(next);
              if (next && !generationFetched.current) {
                setGenerationLoading(true);
                try {
                  const res = await fetch(
                    `/api/chronicle/entries/${entryId}/generation`,
                  );
                  if (res.ok) {
                    const data = await res.json();
                    setGeneration(
                      (data as { generation: GenerationData | null })
                        .generation,
                    );
                  }
                  generationFetched.current = true;
                } finally {
                  setGenerationLoading(false);
                }
              }
            }}
            className="flex w-full items-center gap-2 text-left text-lg font-medium"
          >
            {showAdvanced ? (
              <ChevronDown className="h-5 w-5" />
            ) : (
              <ChevronRight className="h-5 w-5" />
            )}
            Pokročilé
          </button>
        </CardHeader>
        {showAdvanced && (
          <CardContent className="space-y-4">
            {generationLoading ? (
              <div className="text-muted-foreground flex items-center gap-2 text-sm">
                <Loader2 className="h-4 w-4 animate-spin" />
                Načítání...
              </div>
            ) : generation ? (
              <>
                <div className="flex flex-wrap gap-6 text-sm">
                  <span>
                    <strong>Model:</strong> {generation.model}
                  </span>
                  <span>
                    <strong>Tokeny:</strong>{" "}
                    {generation.tokensUsed.toLocaleString("cs-CZ")}
                  </span>
                  <span>
                    <strong>Doba generování:</strong>{" "}
                    {(generation.durationMs / 1000).toFixed(1)} s
                  </span>
                  <span>
                    <strong>Vygenerováno:</strong>{" "}
                    {new Date(generation.createdAt).toLocaleString("cs-CZ")}
                  </span>
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium">Prompt</label>
                  <Textarea
                    value={generation.prompt}
                    readOnly
                    rows={16}
                    className="resize-y font-mono text-xs"
                  />
                </div>
              </>
            ) : (
              <p className="text-muted-foreground text-sm">
                Žádná data o generování — záznam nebyl vytvořen pomocí AI.
              </p>
            )}
          </CardContent>
        )}
      </Card>

      {/* Timestamps */}
      <Card>
        <CardContent className="text-muted-foreground flex gap-6 p-4 text-sm">
          <span>
            <strong>Vytvořeno:</strong>{" "}
            {new Date(entry.createdAt).toLocaleString("cs-CZ")}
          </span>
          <span>
            <strong>Upraveno:</strong>{" "}
            {new Date(entry.updatedAt).toLocaleString("cs-CZ")}
          </span>
        </CardContent>
      </Card>
    </div>
  );
}
