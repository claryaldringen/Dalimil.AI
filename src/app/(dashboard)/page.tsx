"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Header } from "@/components/layout/header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import {
  BookOpen,
  Database,
  Globe,
  Plus,
  FileText,
  ArrowRight,
  AlertTriangle,
} from "lucide-react";

interface DashboardStats {
  knowledgeItemCount: number;
  chronicleEntryCount: number;
  entriesByStatus: Record<string, number>;
  lastCrawl: {
    status: string;
    pagesCrawled: number;
    itemsExtracted: number;
    completedAt: string | null;
  } | null;
}

const STATUS_LABELS: Record<string, string> = {
  draft: "Koncepty",
  review: "K revizi",
  approved: "Schváleno",
  published: "Publikováno",
};

export default function DashboardPage() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [aiMissing, setAiMissing] = useState(false);

  const fetchStats = useCallback(async () => {
    try {
      const [itemsRes, entriesRes, crawlRes, aiRes] = await Promise.all([
        fetch("/api/knowledge-items?limit=0"),
        fetch("/api/chronicle/entries"),
        fetch("/api/crawl/status"),
        fetch("/api/ai/status"),
      ]);

      if (aiRes.ok) {
        const aiData = await aiRes.json();
        setAiMissing(!aiData.configured);
      }

      const itemsData = itemsRes.ok ? await itemsRes.json() : { items: [] };
      const entriesData = entriesRes.ok
        ? await entriesRes.json()
        : { entries: [] };
      const crawlData = crawlRes.ok ? await crawlRes.json() : {};

      const entries = entriesData.entries ?? [];
      const entriesByStatus: Record<string, number> = {};
      for (const entry of entries) {
        entriesByStatus[entry.status] =
          (entriesByStatus[entry.status] ?? 0) + 1;
      }

      setStats({
        knowledgeItemCount: (itemsData.items ?? []).length,
        chronicleEntryCount: entries.length,
        entriesByStatus,
        lastCrawl: crawlData.crawlJob ?? null,
      });
    } catch {
      // Stats fetch failed silently — page still renders
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStats();
  }, [fetchStats]);

  return (
    <div>
      <Header
        title="Přehled"
        description="Rychlý přehled vaší kroniky a znalostní báze"
      />
      <div className="space-y-6 p-6">
        {/* AI key warning */}
        {aiMissing && (
          <div className="flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" />
            <div>
              <p className="text-sm font-medium text-amber-800 dark:text-amber-200">
                Chybí API klíč pro AI
              </p>
              <p className="text-xs text-amber-700 dark:text-amber-300">
                Pro generování kronik nastavte ANTHROPIC_API_KEY nebo
                OPENAI_API_KEY v proměnných prostředí.
              </p>
            </div>
          </div>
        )}

        {/* Stats cards */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {/* Knowledge items */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">
                Znalostní báze
              </CardTitle>
              <Database className="text-muted-foreground h-4 w-4" />
            </CardHeader>
            <CardContent>
              {loading ? (
                <Skeleton className="h-8 w-16" />
              ) : (
                <p className="text-3xl font-bold">
                  {stats?.knowledgeItemCount ?? 0}
                </p>
              )}
              <p className="text-muted-foreground text-xs">položek celkem</p>
            </CardContent>
          </Card>

          {/* Chronicle entries */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">
                Záznamy kroniky
              </CardTitle>
              <BookOpen className="text-muted-foreground h-4 w-4" />
            </CardHeader>
            <CardContent>
              {loading ? (
                <Skeleton className="h-8 w-16" />
              ) : (
                <p className="text-3xl font-bold">
                  {stats?.chronicleEntryCount ?? 0}
                </p>
              )}
              {!loading &&
                stats &&
                Object.keys(stats.entriesByStatus).length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {Object.entries(stats.entriesByStatus).map(
                      ([status, count]) => (
                        <Badge
                          key={status}
                          variant="secondary"
                          className="text-xs"
                        >
                          {STATUS_LABELS[status] ?? status}: {count}
                        </Badge>
                      ),
                    )}
                  </div>
                )}
            </CardContent>
          </Card>

          {/* Last crawl */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">
                Skenování webu
              </CardTitle>
              <Globe className="text-muted-foreground h-4 w-4" />
            </CardHeader>
            <CardContent>
              {loading ? (
                <Skeleton className="h-8 w-16" />
              ) : stats?.lastCrawl ? (
                <>
                  <p className="text-3xl font-bold">
                    {stats.lastCrawl.itemsExtracted}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    nalezených položek · {stats.lastCrawl.pagesCrawled} stránek
                  </p>
                  {stats.lastCrawl.completedAt && (
                    <p className="text-muted-foreground mt-1 text-xs">
                      {new Date(stats.lastCrawl.completedAt).toLocaleDateString(
                        "cs-CZ",
                      )}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-muted-foreground text-sm">
                  Zatím neproběhlo
                </p>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Quick actions */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Rychlé akce</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            <Link href="/chronicle/new">
              <Button>
                <Plus className="mr-2 h-4 w-4" />
                Nový záznam kroniky
              </Button>
            </Link>
            <Link href="/events">
              <Button variant="outline">
                <FileText className="mr-2 h-4 w-4" />
                Znalostní báze
              </Button>
            </Link>
            <Link href="/chronicle">
              <Button variant="outline">
                <ArrowRight className="mr-2 h-4 w-4" />
                Zobrazit kroniku
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
