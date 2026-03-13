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
import { Loader2, Globe } from "lucide-react";
import { ProgressBar } from "@/components/ui/progress-bar";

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
            {job.completedAt && (
              <span className="text-muted-foreground text-xs">
                {new Date(job.completedAt).toLocaleString("cs-CZ")}
              </span>
            )}
            {job.status === "running" && (
              <div className="space-y-1">
                <ProgressBar
                  value={
                    job.pagesDiscovered > 0
                      ? Math.round(
                          (job.pagesCrawled / job.pagesDiscovered) * 100,
                        )
                      : 0
                  }
                  label={`Zpracováno ${job.pagesCrawled} stránek`}
                  sublabel={`Nalezeno ${job.itemsExtracted} událostí`}
                  active
                />
              </div>
            )}
            {job.status === "completed" && (
              <p className="text-muted-foreground text-sm">
                Zpracováno {job.pagesCrawled} stránek, nalezeno{" "}
                {job.itemsExtracted} událostí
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
