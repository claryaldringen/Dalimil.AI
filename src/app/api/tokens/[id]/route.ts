import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { revokeApiToken } from "@/application/use-cases/api-tokens";

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const revoked = await revokeApiToken(getContainer(), session.user.id, id);
  if (!revoked) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return new NextResponse(null, { status: 204 });
}
