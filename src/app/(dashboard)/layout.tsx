import { redirect } from "next/navigation";
import { SessionProvider } from "next-auth/react";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { listChronicles } from "@/application/use-cases/list-chronicles";
import { AppSidebar } from "@/components/workspace/app-sidebar";
import { ChronicleListProvider } from "@/components/workspace/chronicle-list-context";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!session.user.onboardingCompleted || !session.user.municipalityId) {
    redirect("/onboarding");
  }

  const container = getContainer();
  const [municipality, chronicles] = await Promise.all([
    container.municipalityRepository.findById(session.user.municipalityId),
    listChronicles(container, session.user.municipalityId),
  ]);

  return (
    <SessionProvider session={session}>
      <ChronicleListProvider initialChronicles={chronicles}>
        <div className="flex h-dvh overflow-hidden">
          <AppSidebar
            userName={session.user.name ?? ""}
            userEmail={session.user.email ?? ""}
            municipalityName={municipality?.name ?? ""}
          />
          <main className="min-w-0 flex-1 overflow-y-auto">{children}</main>
        </div>
      </ChronicleListProvider>
    </SessionProvider>
  );
}
