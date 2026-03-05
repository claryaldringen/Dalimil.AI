import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { z } from "zod";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";

const createInviteSchema = z.object({
  role: z.enum(["reader", "chronicler", "mayor"]).default("reader"),
});

export async function GET() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (session.user.role !== "mayor") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const container = getContainer();
  const invites = await container.inviteRepository.findByMunicipality(
    session.user.municipalityId,
  );

  return NextResponse.json({ invites });
}

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (session.user.role !== "mayor") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const parsed = createInviteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }

  const token = randomBytes(16).toString("hex");
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

  const container = getContainer();
  const invite = await container.inviteRepository.create({
    municipalityId: session.user.municipalityId,
    role: parsed.data.role,
    token,
    createdBy: session.user.id,
    expiresAt,
  });

  return NextResponse.json({ invite }, { status: 201 });
}
