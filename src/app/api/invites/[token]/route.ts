import { firstMunicipalityId } from "@/application/access/first-municipality";
import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { getInviteStatus } from "@/application/use-cases/register-user";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const result = await getInviteStatus(getContainer(), token);

  if (result.status !== "valid") {
    const errors = {
      "not-found": { error: "Pozvánka nebyla nalezena", status: 404 },
      used: { error: "Pozvánka byla již použita", status: 410 },
      expired: { error: "Pozvánka vypršela", status: 410 },
    } as const;
    const { error, status } = errors[result.status];
    return NextResponse.json({ error }, { status });
  }

  // Return safe info (no internal IDs)
  return NextResponse.json({
    valid: true,
    municipalityName: result.municipalityName,
  });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const municipalityId = await firstMunicipalityId(
    getContainer(),
    session.user.id,
  );
  if (!municipalityId) {
    return NextResponse.json({ error: "Obec nenalezena" }, { status: 404 });
  }

  const { token } = await params;
  const container = getContainer();
  const invite = await container.inviteRepository.findByToken(token);

  if (!invite || invite.municipalityId !== municipalityId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  await container.inviteRepository.delete(invite.id);

  return NextResponse.json({ success: true });
}
