import { NextResponse } from "next/server";
import { getContainer } from "@/container";
import { sessionUser } from "@/app/api/_lib/session";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await sessionUser();
  if (!user.ok) return user.response;

  const { id } = await params;
  const container = getContainer();
  const upload = await container.uploadRepository.findById(id);
  if (
    !upload ||
    !(await container.municipalityMemberRepository.isMember(
      user.userId,
      upload.municipalityId,
    ))
  ) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return NextResponse.json({ upload });
}
