import { notFound } from "next/navigation";
import { getContainer } from "@/container";
import { loadChronicleConversation } from "@/application/use-cases/run-chronicle-chat";
import { ChronicleWorkspace } from "@/components/workspace/chronicle-workspace";
import { requireMunicipalityId } from "../../require-municipality";

export default async function ChroniclePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const municipalityId = await requireMunicipalityId();

  const { id } = await params;
  const container = getContainer();
  const entry = await container.chronicleEntryRepository.findById(id);
  if (!entry || entry.municipalityId !== municipalityId) {
    notFound();
  }
  const messages = await loadChronicleConversation(container, entry.id);

  return (
    <ChronicleWorkspace
      key={entry.id}
      initialEntry={{
        id: entry.id,
        title: entry.title,
        content: entry.content ?? "",
        year: entry.year,
        period: entry.period,
        status: entry.status,
      }}
      initialMessages={messages}
    />
  );
}
