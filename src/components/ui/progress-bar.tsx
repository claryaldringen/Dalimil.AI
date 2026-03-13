import { Loader2 } from "lucide-react";

interface ProgressBarProps {
  /** Progress percentage (0–100) */
  value: number;
  /** Primary label, e.g. "Generuji sekci: Úvod — svět, leden" */
  label?: string;
  /** Secondary label, e.g. "Krok 3 z 12" */
  sublabel?: string;
  /** Show spinner animation when active */
  active?: boolean;
}

export function ProgressBar({
  value,
  label,
  sublabel,
  active,
}: ProgressBarProps) {
  const clamped = Math.max(0, Math.min(100, value));

  return (
    <div className="space-y-2">
      {/* Labels row */}
      {(label || sublabel || active !== undefined) && (
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {active && <Loader2 className="h-4 w-4 shrink-0 animate-spin" />}
            {label && (
              <p className="text-muted-foreground truncate text-sm">{label}</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {sublabel && (
              <span className="text-muted-foreground text-xs">{sublabel}</span>
            )}
            <span className="text-sm font-medium tabular-nums">
              {Math.round(clamped)}%
            </span>
          </div>
        </div>
      )}

      {/* Bar */}
      <div className="bg-muted h-2 w-full overflow-hidden rounded-full">
        <div
          className="bg-primary h-full rounded-full"
          style={{
            width: `${clamped}%`,
            transition: "width 300ms ease-out",
          }}
        />
      </div>
    </div>
  );
}
