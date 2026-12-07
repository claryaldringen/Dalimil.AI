import { cache } from "react";
import { redirect } from "next/navigation";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { isSetupOpen } from "@/application/use-cases/run-setup-chat";

/** Where a session whose user no longer exists signs in again. */
export const EXPIRED_LOGIN = "/login?expired=1";

/**
 * The signed-in user as stored now. The session token can be older: it does
 * not know about a municipality confirmed in the setup chat until refreshed.
 */
export const getCurrentUser = cache(async () => {
  const session = await auth();
  if (!session?.user?.id) return null;
  return getContainer().userRepository.findById(session.user.id);
});

/** Whether the signed-in user is still setting up their municipality. */
export const getSetupOpen = cache(async (): Promise<boolean> => {
  const user = await getCurrentUser();
  if (!user) return false;
  return isSetupOpen(getContainer(), user);
});

/** The user's municipality; without one the user goes to the setup chat. */
export async function requireMunicipalityId(): Promise<string> {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const user = await getCurrentUser();
  if (!user) redirect(EXPIRED_LOGIN);
  if (!user.municipalityId) redirect("/");
  return user.municipalityId;
}
