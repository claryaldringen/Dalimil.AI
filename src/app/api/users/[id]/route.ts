import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { ROLES } from "@/domain/value-objects/role";

const updateUserSchema = z.object({
  role: z.enum(ROLES).optional(),
  name: z.string().min(1).max(100).optional(),
});

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (session.user.role !== "mayor") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const container = getContainer();
  const existing = await container.userRepository.findById(id);

  if (!existing || existing.municipalityId !== session.user.municipalityId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Neplatný formát požadavku" },
      { status: 400 },
    );
  }
  const result = updateUserSchema.safeParse(body);

  if (!result.success) {
    return NextResponse.json(
      { error: "Validation failed", details: result.error.flatten() },
      { status: 400 },
    );
  }

  if (result.data.role && id === session.user.id) {
    return NextResponse.json(
      { error: "Cannot change own role" },
      { status: 400 },
    );
  }

  const updated = await container.userRepository.update(id, result.data);
  const { hashedPassword: _hashedPassword, ...user } = updated;

  return NextResponse.json({ user });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (session.user.role !== "mayor") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;

  if (id === session.user.id) {
    return NextResponse.json({ error: "Cannot delete self" }, { status: 400 });
  }

  const container = getContainer();
  const existing = await container.userRepository.findById(id);

  if (!existing || existing.municipalityId !== session.user.municipalityId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  await container.userRepository.delete(id);

  return NextResponse.json({ success: true });
}
