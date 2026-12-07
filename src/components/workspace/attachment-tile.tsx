"use client";

import {
  AlertTriangle,
  Check,
  FileText,
  Image as ImageIcon,
  Loader2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { pluralPodklady } from "./attachments";

export type TileState = "uploading" | "processing" | "completed" | "failed";

interface AttachmentTileProps {
  fileName: string;
  mimeType: string;
  state: TileState;
  itemsCreated?: number;
  error?: string | null;
  onRemove?: () => void;
}

function statusText(state: TileState, itemsCreated: number): string {
  switch (state) {
    case "uploading":
      return "Nahrávám…";
    case "processing":
      return "Čtu…";
    case "completed":
      return `Hotovo – ${pluralPodklady(itemsCreated)}`;
    case "failed":
      return "Nepodařilo se přečíst";
  }
}

export function AttachmentTile({
  fileName,
  mimeType,
  state,
  itemsCreated = 0,
  error,
  onRemove,
}: AttachmentTileProps) {
  const Icon = mimeType.startsWith("image/") ? ImageIcon : FileText;
  const busy = state === "uploading" || state === "processing";

  return (
    <div
      className={cn(
        "bg-background relative flex w-56 items-center gap-2.5 rounded-xl border px-3 py-2 text-left",
        state === "failed" && "border-amber-300 bg-amber-50",
      )}
      title={state === "failed" && error ? error : fileName}
    >
      <div className="bg-muted flex size-8 shrink-0 items-center justify-center rounded-lg">
        <Icon className="text-muted-foreground size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{fileName}</p>
        <p
          className={cn(
            "text-muted-foreground flex items-center gap-1 text-xs",
            state === "failed" && "text-amber-900",
          )}
          aria-live="polite"
        >
          {busy ? (
            <Loader2 className="size-3 animate-spin" />
          ) : state === "failed" ? (
            <AlertTriangle className="size-3" />
          ) : (
            <Check className="size-3 text-emerald-700" />
          )}
          {statusText(state, itemsCreated)}
        </p>
      </div>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Odebrat ${fileName}`}
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring -mr-1 rounded-md p-1 outline-none focus-visible:ring-2"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}
