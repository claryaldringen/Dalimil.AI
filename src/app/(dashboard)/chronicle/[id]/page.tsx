import { notFound, redirect } from "next/navigation";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { loadChronicleConversation } from "@/application/use-cases/run-chronicle-chat";
import { ChronicleWorkspace } from "@/components/workspace/chronicle-workspace";

export default async function ChroniclePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session?.user?.municipalityId) redirect("/login");

  const { id } = await params;
  const container = getContainer();
  const entry = await container.chronicleEntryRepository.findById(id);
  if (!entry || entry.municipalityId !== session.user.municipalityId) {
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
