import { NextResponse } from "next/server";
import { getContainer } from "@/container";
import { sessionUser } from "@/app/api/_lib/session";
import {
  discardNewChronicleDraft,
  findNewChronicleDraft,
} from "@/application/use-cases/new-chronicle-draft";

/** The new chronicle being set up ("Nová kronika"), or null. */
export async function GET() {
  const user = await sessionUser();
  if (!user.ok) return user.response;
  const draft = await findNewChronicleDraft(getContainer(), user.userId);
  return NextResponse.json({ draft });
}

/** Throws the new chronicle being set up away. */
export async function DELETE() {
  const user = await sessionUser();
  if (!user.ok) return user.response;
  await discardNewChronicleDraft(getContainer(), user.userId);
  return NextResponse.json({ ok: true });
}
