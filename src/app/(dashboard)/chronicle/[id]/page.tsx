import { Header } from "@/components/layout/header";
import { ChronicleEntryDetail } from "@/components/chronicle/chronicle-entry-detail";

export default async function ChronicleEntryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <div>
      <Header
        title="Záznam v kronice"
        description="Zobrazení a úpravy záznamu"
      />
      <div className="p-6">
        <ChronicleEntryDetail entryId={id} />
      </div>
    </div>
  );
}
