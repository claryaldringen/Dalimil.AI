import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const container = getContainer();
  const invite = await container.inviteRepository.findByToken(token);

  if (!invite) {
    return NextResponse.json(
      { error: "Pozvánka nebyla nalezena" },
      { status: 404 },
    );
  }

  if (invite.usedAt) {
    return NextResponse.json(
      { error: "Pozvánka byla již použita" },
      { status: 410 },
    );
  }

  if (invite.expiresAt < new Date()) {
    return NextResponse.json({ error: "Pozvánka vypršela" }, { status: 410 });
  }

  // Return safe info (no internal IDs)
  const municipality = await container.municipalityRepository.findById(
    invite.municipalityId,
  );

  return NextResponse.json({
    valid: true,
    municipalityName: municipality?.name ?? "Neznámá obec",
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
  if (!session.user.municipalityId) {
    return NextResponse.json(
      { error: "No municipality assigned" },
      { status: 403 },
    );
  }

  const { token } = await params;
  const container = getContainer();
  const invite = await container.inviteRepository.findByToken(token);

  if (!invite || invite.municipalityId !== session.user.municipalityId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  await container.inviteRepository.delete(invite.id);

  return NextResponse.json({ success: true });
}
