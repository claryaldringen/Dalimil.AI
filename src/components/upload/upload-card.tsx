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
import { Upload, FileText, CheckCircle2, XCircle, Loader2 } from "lucide-react";

interface UploadItem {
  id: string;
  fileName: string;
  fileSize: number;
  status: "processing" | "completed" | "failed";
  documentType: string | null;
  itemsCreated: number;
  errorMessage: string | null;
  createdAt: string;
}

const STATUS_CONFIG = {
  processing: {
    label: "Zpracovává se",
    variant: "default" as const,
    icon: Loader2,
  },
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

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Upload className="h-4 w-4" />
          Nahrání dokumentů
        </CardTitle>
        <CardDescription>
          Nahrajte dokumenty (PDF, DOCX, obrázky) pro automatickou extrakci
          událostí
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
              accept=".pdf,.docx,.txt,.csv,.jpg,.jpeg,.png,.webp"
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
                    <StatusIcon
                      className={`h-4 w-4 ${upload.status === "processing" ? "animate-spin" : ""}`}
                    />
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
