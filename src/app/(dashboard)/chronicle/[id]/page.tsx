import { notFound, redirect } from "next/navigation";
import { getContainer } from "@/container";
import {
  isChronicleTurnRunning,
  loadChronicleConversation,
} from "@/application/use-cases/run-chronicle-chat";
import { ChronicleWorkspace } from "@/components/workspace/chronicle-workspace";
import { requireChronicleAccess } from "@/application/access/require-member";
import { EXPIRED_LOGIN, getCurrentUser } from "../../current-user";

export default async function ChroniclePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect(EXPIRED_LOGIN);

  const { id } = await params;
  const container = getContainer();
  const entry = await requireChronicleAccess(container, user.id, id).catch(
    () => null,
  );
  if (!entry) notFound();
  // Asked before loading the messages: a turn that ends in between has its
  // reply stored already, so the page never asks it again.
  const turnRunning = isChronicleTurnRunning(entry.id);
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
        municipalityId: entry.municipalityId,
      }}
      initialMessages={messages}
      turnRunning={turnRunning}
    />
  );
}
