import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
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

  const { id } = await params;
  const container = getContainer();
  const upload = await container.uploadRepository.findById(id);

  if (!upload || upload.municipalityId !== session.user.municipalityId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return NextResponse.json({ upload });
}
