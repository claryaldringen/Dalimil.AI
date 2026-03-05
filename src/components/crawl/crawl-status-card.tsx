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
import { Loader2, Globe, CheckCircle2, XCircle, Clock } from "lucide-react";

interface CrawlJob {
  id: string;
  status: "pending" | "running" | "completed" | "failed";
  trigger: string;
  pagesDiscovered: number;
  pagesCrawled: number;
  itemsExtracted: number;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

const STATUS_CONFIG = {
  pending: {
    label: "Čeká na spuštění",
    variant: "secondary" as const,
    icon: Clock,
  },
  running: {
    label: "Probíhá skenování",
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

export function CrawlStatusCard() {
  const [job, setJob] = useState<CrawlJob | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/crawl/status");
      if (!res.ok) return;
      const data = await res.json();
      setJob(data.crawlJob);
    } catch (err) {
      console.error("Failed to fetch crawl status:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  // Auto-poll when running
  useEffect(() => {
    if (job?.status !== "running" && job?.status !== "pending") return;
    const interval = setInterval(fetchStatus, 3000);
    return () => clearInterval(interval);
  }, [job?.status, fetchStatus]);

  const handleStart = async () => {
    setStarting(true);
    try {
      const res = await fetch("/api/crawl/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error("Failed to start crawl");
      const data = await res.json();
      if (data.crawlJob) {
        setJob(data.crawlJob);
      }
    } catch {
      toast.error("Nepodařilo se spustit skenování");
    } finally {
      setStarting(false);
    }
  };

  if (loading) return null;

  const isRunning = job?.status === "running" || job?.status === "pending";
  const config = job ? STATUS_CONFIG[job.status] : null;
  const StatusIcon = config?.icon;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Globe className="h-4 w-4" />
            Skenování webu
          </CardTitle>
          <CardDescription>
            Automatický sběr událostí z webu obce
          </CardDescription>
        </div>
        <Button
          size="sm"
          onClick={handleStart}
          disabled={isRunning || starting}
        >
          {starting ? (
            <>
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
              Spouštím...
            </>
          ) : (
            "Spustit skenování"
          )}
        </Button>
      </CardHeader>
      <CardContent>
        {job ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              {StatusIcon && (
                <StatusIcon
                  className={`h-4 w-4 ${job.status === "running" ? "animate-spin" : ""}`}
                />
              )}
              <Badge variant={config?.variant}>{config?.label}</Badge>
              {job.completedAt && (
                <span className="text-muted-foreground text-xs">
                  {new Date(job.completedAt).toLocaleString("cs-CZ")}
                </span>
              )}
            </div>
            {(job.status === "running" || job.status === "completed") && (
              <p className="text-muted-foreground text-sm">
                Zpracováno {job.pagesCrawled}/{job.pagesDiscovered} stránek,
                nalezeno {job.itemsExtracted} událostí
              </p>
            )}
            {job.status === "failed" && job.errorMessage && (
              <p className="text-destructive text-sm">{job.errorMessage}</p>
            )}
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            Zatím nebylo provedeno žádné skenování webu.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
