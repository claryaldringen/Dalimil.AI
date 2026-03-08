import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";

export async function GET() {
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

  const container = getContainer();
  const invites = await container.inviteRepository.findByMunicipality(
    session.user.municipalityId,
  );

  return NextResponse.json({ invites });
}

export async function POST() {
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

  const token = randomBytes(16).toString("hex");
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

  const container = getContainer();
  const invite = await container.inviteRepository.create({
    municipalityId: session.user.municipalityId,
    token,
    createdBy: session.user.id,
    expiresAt,
  });

  return NextResponse.json({ invite }, { status: 201 });
}
