"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ProgressBar } from "@/components/ui/progress-bar";
import { useAnimatedProgress } from "@/hooks/use-animated-progress";
import { Upload, FileText, CheckCircle2, XCircle, Loader2 } from "lucide-react";
import { ACCEPT_ATTRIBUTE } from "@/application/validators/upload";

interface UploadItem {
  id: string;
  fileName: string;
  fileSize: number;
  status: "processing" | "completed" | "failed";
  processingStep: "extracting" | "analyzing" | "saving" | null;
  processingDetail: string | null;
  documentType: string | null;
  itemsCreated: number;
  errorMessage: string | null;
  createdAt: string;
}

const STEP_LABELS: Record<string, string> = {
  extracting: "Extrahuji text",
  analyzing: "Analyzuji obsah",
  saving: "Ukládám položky",
};

function getStepLabel(upload: UploadItem): string | null {
  if (!upload.processingStep) return null;
  const base = STEP_LABELS[upload.processingStep] ?? upload.processingStep;
  if (upload.processingStep === "analyzing" && upload.processingDetail) {
    const [current, total] = upload.processingDetail.split("/");
    if (total && Number(total) > 1) {
      return `${base} (část ${current} z ${total})`;
    }
  }
  return base;
}

/**
 * Compute a target progress percentage based on the processing step.
 * extracting: 0–10%, analyzing: 10–90% (split by chunks), saving: 90–97%
 */
function getTargetProgress(upload: UploadItem): number {
  if (upload.status === "completed") return 100;
  if (upload.status === "failed") return 100;
  if (!upload.processingStep) return 2;

  switch (upload.processingStep) {
    case "extracting":
      return 8;
    case "analyzing": {
      if (!upload.processingDetail) return 15;
      const [cur, tot] = upload.processingDetail.split("/").map(Number);
      if (!tot || tot < 1) return 15;
      const sliceSize = 80 / tot;
      return Math.round(10 + (cur - 1) * sliceSize + sliceSize * 0.1);
    }
    case "saving":
      return 93;
    default:
      return 5;
  }
}

function ProcessingUploadRow({ upload }: { upload: UploadItem }) {
  const target = getTargetProgress(upload);
  const pct = useAnimatedProgress(target, upload.status === "processing");
  const stepLabel = getStepLabel(upload);

  return (
    <div className="rounded-md border p-3">
      <div className="mb-2 flex items-center gap-3">
        <FileText className="text-muted-foreground h-4 w-4" />
        <div>
          <p className="text-sm font-medium">{upload.fileName}</p>
          <p className="text-muted-foreground text-xs">
            {formatSize(upload.fileSize)}
          </p>
        </div>
      </div>
      <ProgressBar value={pct} label={stepLabel ?? "Zpracovává se…"} active />
    </div>
  );
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const STATUS_CONFIG = {
  completed: {
    label: "Dokončeno",
    variant: "outline" as const,
    icon: CheckCircle2,
  },
  failed: {
    label: "Chyba",
    variant: "destructive" as const,
    icon: XCircle,
  },
};

export function UploadCard() {
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const fetchUploads = useCallback(async () => {
    try {
      const res = await fetch("/api/uploads");
      if (!res.ok) return;
      const data = await res.json();
      setUploads(data.uploads ?? []);
    } catch (err) {
      console.error("Failed to fetch uploads:", err);
    }
  }, []);

  useEffect(() => {
    fetchUploads();
  }, [fetchUploads]);

  // Auto-poll when any upload is processing
  useEffect(() => {
    if (!uploads.some((u) => u.status === "processing")) return;
    const interval = setInterval(fetchUploads, 3000);
    return () => clearInterval(interval);
  }, [uploads, fetchUploads]);

  const handleUpload = async (file: File) => {
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/uploads", {
        method: "POST",
        body: formData,
      });
      if (res.ok) {
        await fetchUploads();
      }
    } catch {
      toast.error("Nepodařilo se nahrát soubor");
    } finally {
      setUploading(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) handleUpload(file);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleUpload(file);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Upload className="h-4 w-4" />
          Nahrání dokumentů
        </CardTitle>
        <CardDescription>
          Nahrajte dokumenty a fotky (PDF, Word, Excel, OpenDocument,
          PowerPoint, JPG, PNG, HEIC) pro automatickou extrakci událostí
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed p-6 transition-colors ${
            dragOver
              ? "border-primary bg-primary/5"
              : "border-muted-foreground/25"
          }`}
        >
          <Upload className="text-muted-foreground mb-2 h-8 w-8" />
          <p className="text-muted-foreground mb-2 text-sm">
            Přetáhněte soubor sem nebo
          </p>
          <label>
            <input
              type="file"
              className="hidden"
              accept={ACCEPT_ATTRIBUTE}
              onChange={handleFileSelect}
              disabled={uploading}
            />
            <Button variant="outline" size="sm" asChild disabled={uploading}>
              <span>
                {uploading ? (
                  <>
                    <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                    Nahrávám...
                  </>
                ) : (
                  "Vyberte soubor"
                )}
              </span>
            </Button>
          </label>
        </div>

        {uploads.length > 0 && (
          <div className="space-y-2">
            {uploads.map((upload) => {
              if (upload.status === "processing") {
                return <ProcessingUploadRow key={upload.id} upload={upload} />;
              }

              const config = STATUS_CONFIG[upload.status];
              const StatusIcon = config.icon;
              return (
                <div
                  key={upload.id}
                  className="flex items-center justify-between rounded-md border p-3"
                >
                  <div className="flex items-center gap-3">
                    <FileText className="text-muted-foreground h-4 w-4" />
                    <div>
                      <p className="text-sm font-medium">{upload.fileName}</p>
                      <p className="text-muted-foreground text-xs">
                        {formatSize(upload.fileSize)}
                        {upload.itemsCreated > 0 &&
                          ` · ${upload.itemsCreated} položek`}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusIcon className="h-4 w-4" />
                    <Badge variant={config.variant}>{config.label}</Badge>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
