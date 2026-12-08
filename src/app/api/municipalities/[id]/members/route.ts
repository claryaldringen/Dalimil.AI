import { NextResponse } from "next/server";
import { sessionMember } from "@/app/api/_lib/session";
import { getContainer } from "@/container";

/** The people with access to the municipality. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const access = await sessionMember(id);
  if (!access.ok) return access.response;
  const users = await getContainer().userRepository.findByMunicipality(id);
  return NextResponse.json({
    members: users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      you: u.id === access.userId,
    })),
  });
}
