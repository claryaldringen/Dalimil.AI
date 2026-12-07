import { redirect } from "next/navigation";
import { SessionProvider } from "next-auth/react";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { listChronicles } from "@/application/use-cases/list-chronicles";
import { AppSidebar } from "@/components/workspace/app-sidebar";
import { ChronicleListProvider } from "@/components/workspace/chronicle-list-context";
import { SessionSync } from "@/components/workspace/session-sync";
import {
  EXPIRED_LOGIN,
  getCurrentUser,
  getSetupOpen,
} from "./require-municipality";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const user = await getCurrentUser();
  if (!user) redirect(EXPIRED_LOGIN);

  const container = getContainer();
  const municipalityId = user.municipalityId;
  const [municipality, chronicles, setupOpen] = municipalityId
    ? await Promise.all([
        container.municipalityRepository.findById(municipalityId),
        listChronicles(container, municipalityId),
        getSetupOpen(),
      ])
    : [null, [], true];

  return (
    <SessionProvider session={session}>
      <SessionSync municipalityId={municipalityId} />
      <ChronicleListProvider initialChronicles={chronicles}>
        <div className="flex h-dvh overflow-hidden">
          <AppSidebar
            userName={session.user.name ?? ""}
            userEmail={session.user.email ?? ""}
            municipalityName={municipality?.name ?? ""}
            setupMode={setupOpen}
          />
          <main className="min-w-0 flex-1 overflow-y-auto">{children}</main>
        </div>
      </ChronicleListProvider>
    </SessionProvider>
  );
}
