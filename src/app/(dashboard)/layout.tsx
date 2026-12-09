import { redirect } from "next/navigation";
import { SessionProvider } from "next-auth/react";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { listChronicles } from "@/application/use-cases/list-chronicles";
import { listMunicipalities } from "@/application/use-cases/list-municipalities";
import { findNewChronicleDraft } from "@/application/use-cases/new-chronicle-draft";
import { AppSidebar } from "@/components/workspace/app-sidebar";
import { ChronicleListProvider } from "@/components/workspace/chronicle-list-context";
import { EXPIRED_LOGIN, getCurrentUser } from "./current-user";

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
  const [chronicles, municipalities, draft] = await Promise.all([
    listChronicles(container, user.id),
    listMunicipalities(container, user.id),
    findNewChronicleDraft(container, user.id),
  ]);

  return (
    <SessionProvider session={session}>
      <ChronicleListProvider
        initialChronicles={chronicles}
        initialMunicipalities={municipalities}
        initialDraft={draft}
      >
        <div className="flex h-dvh overflow-hidden">
          <AppSidebar
            userName={session.user.name ?? ""}
            userEmail={session.user.email ?? ""}
          />
          <main className="min-w-0 flex-1 overflow-y-auto">{children}</main>
        </div>
      </ChronicleListProvider>
    </SessionProvider>
  );
}
