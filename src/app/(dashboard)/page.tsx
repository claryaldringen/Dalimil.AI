import { redirect } from "next/navigation";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { listChronicles } from "@/application/use-cases/list-chronicles";
import { WelcomeEmptyState } from "@/components/workspace/welcome-empty-state";

export default async function HomePage() {
  const session = await auth();
  if (!session?.user?.municipalityId) redirect("/login");

  const chronicles = await listChronicles(
    getContainer(),
    session.user.municipalityId,
  );
  const latest = [...chronicles].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  )[0];
  if (latest) redirect(`/chronicle/${latest.id}`);

  return <WelcomeEmptyState />;
}
