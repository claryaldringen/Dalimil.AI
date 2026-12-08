import { firstMunicipalityId } from "@/application/access/first-municipality";
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { randomBytes } from "crypto";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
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

  const { id } = await params;
  const container = getContainer();
  const existing = await container.userRepository.findById(id);

  if (
    !existing ||
    !(await container.municipalityMemberRepository.isMember(
      existing.id,
      municipalityId,
    ))
  ) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Generate a temporary password
  const tempPassword = randomBytes(4).toString("hex"); // 8 char hex string
  const hashedPassword = await bcrypt.hash(tempPassword, 12);

  await container.userRepository.update(id, { hashedPassword });

  return NextResponse.json({ tempPassword });
}
