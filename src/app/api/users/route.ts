import { NextResponse } from "next/server";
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
  const users = await container.userRepository.findByMunicipality(
    session.user.municipalityId,
  );

  return NextResponse.json({
    users: users.map(({ hashedPassword: _hashedPassword, ...u }) => u),
  });
}
