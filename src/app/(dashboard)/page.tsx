import { redirect } from "next/navigation";
import { getContainer } from "@/container";
import { listChronicles } from "@/application/use-cases/list-chronicles";
import { EXPIRED_LOGIN, getCurrentUser } from "./current-user";

/** Opens the most recently changed chronicle, or starts a new one. */
export default async function HomePage() {
  const user = await getCurrentUser();
  if (!user) redirect(EXPIRED_LOGIN);
  const chronicles = await listChronicles(getContainer(), user.id);
  const latest = [...chronicles].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  )[0];
  redirect(latest ? `/chronicle/${latest.id}` : "/new");
}
