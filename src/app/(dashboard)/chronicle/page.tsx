import Link from "next/link";
import { Header } from "@/components/layout/header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BookOpen, Plus } from "lucide-react";
import { ChronicleEntryList } from "@/components/chronicle/chronicle-entry-list";

export default function ChroniclePage() {
  return (
    <div>
      <Header title="Kronika" description="Záznamy v obecní kronice">
        <Link href="/chronicle/new">
          <Button>
            <Plus className="mr-2 h-4 w-4" />
            Nový záznam
          </Button>
        </Link>
      </Header>
      <div className="p-6">
        <ChronicleEntryList />
      </div>
    </div>
  );
}
