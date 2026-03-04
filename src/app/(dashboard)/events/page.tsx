import { Header } from "@/components/layout/header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Calendar } from "lucide-react";
import { CrawlStatusCard } from "@/components/crawl/crawl-status-card";
import { UploadCard } from "@/components/upload/upload-card";

export default function EventsPage() {
  return (
    <div>
      <Header
        title="Události"
        description="Zdrojové události pro záznamy v kronice"
      >
        <Button>Nová událost</Button>
      </Header>
      <div className="space-y-6 p-6">
        <CrawlStatusCard />
        <UploadCard />
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Calendar className="h-5 w-5" />
              Zatím žádné události
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-muted-foreground">
              Přidejte události, které se v obci odehrály. Tyto události pak
              poslouží jako podklad pro AI generování kronikářského záznamu.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
