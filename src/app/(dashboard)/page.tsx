import { redirect } from "next/navigation";
import { getContainer } from "@/container";
import { listChronicles } from "@/application/use-cases/list-chronicles";
import { loadSetupConversation } from "@/application/use-cases/run-setup-chat";
import { WelcomeEmptyState } from "@/components/workspace/welcome-empty-state";
import { SetupWorkspace } from "@/components/workspace/setup-workspace";
import { EXPIRED_LOGIN, getCurrentUser, getSetupOpen } from "./current-user";

export default async function HomePage() {
  const user = await getCurrentUser();
  if (!user) redirect(EXPIRED_LOGIN);
  const container = getContainer();

  if (await getSetupOpen()) {
    const [municipalityId] =
      await container.municipalityMemberRepository.findMunicipalityIds(user.id);
    const [messages, municipality] = await Promise.all([
      loadSetupConversation(container, user.id),
      municipalityId
        ? container.municipalityRepository.findById(municipalityId)
        : null,
    ]);
    return (
      <SetupWorkspace
        initialMessages={messages}
        initialMunicipality={
          municipality
            ? {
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

  const chronicles = await listChronicles(container, user.id);
  const latest = [...chronicles].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  )[0];
  if (latest) redirect(`/chronicle/${latest.id}`);

  return <WelcomeEmptyState />;
}
