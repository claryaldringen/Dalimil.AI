import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { resolveChronicleSections } from "@/application/use-cases/resolve-chronicle-sections";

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
  const sections = await resolveChronicleSections(
    { municipalityRepository: container.municipalityRepository },
    session.user.municipalityId,
  );

  return NextResponse.json(sections);
}
