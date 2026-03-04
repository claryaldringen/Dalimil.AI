"use client";

import { useState } from "react";
import { Header } from "@/components/layout/header";
import { Button } from "@/components/ui/button";
import { Plus } from "lucide-react";
import { CrawlStatusCard } from "@/components/crawl/crawl-status-card";
import { UploadCard } from "@/components/upload/upload-card";
import { KnowledgeItemList } from "@/components/knowledge/knowledge-item-list";
import { KnowledgeItemDialog } from "@/components/knowledge/knowledge-item-dialog";

export default function EventsPage() {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editItem, setEditItem] = useState<{
    id: string;
    title: string;
    content: string | null;
    type: string;
    category: string | null;
    date: string | null;
    dateEnd: string | null;
  } | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  function handleCreate() {
    setEditItem(null);
    setDialogOpen(true);
  }

  function handleEdit(item: {
    id: string;
    title: string;
    content: string | null;
    type: string;
    category: string | null;
    date: string | null;
    dateEnd: string | null;
  }) {
    setEditItem(item);
    setDialogOpen(true);
  }

  function handleSuccess() {
    setRefreshKey((k) => k + 1);
  }

  return (
    <div>
      <Header
        title="Znalostní báze"
        description="Data a události pro záznamy v kronice"
      >
        <Button onClick={handleCreate}>
          <Plus className="mr-2 h-4 w-4" />
          Přidat záznam
        </Button>
      </Header>
      <div className="space-y-6 p-6">
        <div className="grid gap-6 md:grid-cols-2">
          <CrawlStatusCard />
          <UploadCard />
        </div>
        <KnowledgeItemList onEdit={handleEdit} refreshKey={refreshKey} />
      </div>

      <KnowledgeItemDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        item={editItem}
        onSuccess={handleSuccess}
      />
    </div>
  );
}
