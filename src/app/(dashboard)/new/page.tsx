import { notFound, redirect } from "next/navigation";
import { getContainer } from "@/container";
import { NotFoundError } from "@/domain/errors";
import {
  isSetupTurnRunning,
  loadSetupConversation,
} from "@/application/use-cases/run-setup-chat";
import { startNewChronicleDraft } from "@/application/use-cases/start-new-chronicle-draft";
import { SetupWorkspace } from "@/components/workspace/setup-workspace";
import { requireUser } from "../current-user";

/**
 * "Nová kronika": the conversation in which Dalimil settles the municipality
 * and the year. It continues where it ended until a chronicle is created;
 * `?municipality=<id>` (from a municipality's page) starts it afresh with
 * that municipality settled.
 */
export default async function NewChroniclePage({
  searchParams,
}: {
  searchParams: Promise<{ municipality?: string }>;
}) {
  const user = await requireUser();
  const container = getContainer();

  const { municipality: requested } = await searchParams;
  if (requested) {
    try {
      await startNewChronicleDraft(container, user.id, requested);
    } catch (e) {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }
    // A reload must not start the conversation over again.
    redirect("/new");
  }

  // Asked before loading the messages: a turn that ends in between has its
  // reply stored already, so the page never asks it again.
  const turnRunning = isSetupTurnRunning(user.id);
  const [messages, draft] = await Promise.all([
    loadSetupConversation(container, user.id),
    container.chronicleDraftRepository.get(user.id),
  ]);
  const draftId = draft?.municipalityId ?? null;
  const municipality =
    draftId &&
    (await container.municipalityMemberRepository.isMember(user.id, draftId))
      ? await container.municipalityRepository.findById(draftId)
      : null;

  return (
    <SetupWorkspace
      initialMessages={messages}
      turnRunning={turnRunning}
      initialMunicipality={
        municipality
          ? {
              id: municipality.id,
              name: municipality.name,
              district: municipality.district,
              region: municipality.region,
              ico: municipality.ico,
              websiteUrl: municipality.websiteUrl,
            }
          : null
      }
    />
  );
}
