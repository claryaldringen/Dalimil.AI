import { NextResponse } from "next/server";
import type { ChronicleEntry } from "@/domain/entities";
import { NotFoundError } from "@/domain/errors";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import {
  requireChronicleAccess,
  requireMember,
} from "@/application/access/require-member";

type Denied = { ok: false; response: NextResponse };

const unauthorized = (): Denied => ({
  ok: false,
  response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
});
const notFound = (error: string): Denied => ({
  ok: false,
  response: NextResponse.json({ error }, { status: 404 }),
});

/** The signed-in user's id. */
export async function sessionUser(): Promise<
  { ok: true; userId: string } | Denied
> {
  const session = await auth();
  const userId = session?.user?.id;
  return userId ? { ok: true, userId } : unauthorized();
}

/** The chronicle, when the signed-in user is a member of its municipality. */
export async function sessionChronicle(
  id: string,
): Promise<{ ok: true; userId: string; entry: ChronicleEntry } | Denied> {
  const user = await sessionUser();
  if (!user.ok) return user;
  try {
    const entry = await requireChronicleAccess(getContainer(), user.userId, id);
    return { ok: true, userId: user.userId, entry };
  } catch (e) {
    if (e instanceof NotFoundError) return notFound("Kronika nenalezena");
    throw e;
  }
}

/** The signed-in user, when they are a member of the municipality. */
export async function sessionMember(
  municipalityId: string,
): Promise<{ ok: true; userId: string } | Denied> {
  const user = await sessionUser();
  if (!user.ok) return user;
  try {
    await requireMember(getContainer(), user.userId, municipalityId);
    return user;
  } catch (e) {
    if (e instanceof NotFoundError) return notFound("Obec nenalezena");
    throw e;
  }
}
