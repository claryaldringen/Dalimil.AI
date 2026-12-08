import { cache } from "react";
import { redirect } from "next/navigation";
import type { User } from "@/domain/entities";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { isSetupOpen } from "@/application/use-cases/run-setup-chat";
import { firstMunicipalityId } from "@/application/access/first-municipality";

/** Where a session whose user no longer exists signs in again. */
export const EXPIRED_LOGIN = "/login?expired=1";

/** The signed-in user as stored now (the session only carries the id). */
export const getCurrentUser = cache(async () => {
  const session = await auth();
  if (!session?.user?.id) return null;
  return getContainer().userRepository.findById(session.user.id);
});

/** The signed-in user; without one the browser goes to sign in. */
export async function requireUser(): Promise<User> {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const user = await getCurrentUser();
  if (!user) redirect(EXPIRED_LOGIN);
  return user;
}

/** Whether the signed-in user is still setting up their municipality. */
export const getSetupOpen = cache(async (): Promise<boolean> => {
  const user = await getCurrentUser();
  if (!user) return false;
  return isSetupOpen(getContainer(), user.id);
});

/**
 * Transitional, for the old single-municipality pages (/municipality,
 * /events, /admin): the user's first municipality; without one the user goes
 * to the setup on /. Goes away with those pages.
 */
export async function requireFirstMunicipalityId(): Promise<string> {
  const user = await requireUser();
  const municipalityId = await firstMunicipalityId(getContainer(), user.id);
  if (!municipalityId) redirect("/");
  return municipalityId;
}
