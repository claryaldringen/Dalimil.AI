import { NextResponse } from "next/server";
import { getContainer } from "@/container";
import { listMunicipalities } from "@/application/use-cases/list-municipalities";
import { sessionUser } from "@/app/api/_lib/session";

/** The signed-in user's municipalities, for the sidebar. */
export async function GET() {
  const user = await sessionUser();
  if (!user.ok) return user.response;
  const municipalities = await listMunicipalities(getContainer(), user.userId);
  return NextResponse.json({ municipalities });
}
