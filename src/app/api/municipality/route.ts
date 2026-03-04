import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";

const updateMunicipalitySchema = z.object({
  name: z.string().min(1).max(200).optional(),
  websiteUrl: z.string().url().max(500).optional().or(z.literal("")),
  aiModelId: z.string().max(100).optional().or(z.literal("")),
});

export async function GET() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const container = getContainer();
  const municipality = await container.municipalityRepository.findById(
    session.user.municipalityId,
  );

  if (!municipality) {
    return NextResponse.json(
      { error: "Municipality not found" },
      { status: 404 },
    );
  }

  return NextResponse.json({ municipality });
}

export async function PATCH(request: Request) {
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
    return NextResponse.json(
      { error: "Neplatný formát požadavku" },
      { status: 400 },
    );
  }
  const parsed = updateMunicipalitySchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const updateData: Record<string, unknown> = { ...parsed.data };

  // Convert empty strings to null
  for (const key of Object.keys(updateData)) {
    if (updateData[key] === "") {
      updateData[key] = null;
    }
  }

  const container = getContainer();
  const municipality = await container.municipalityRepository.update(
    session.user.municipalityId,
    updateData,
  );

  return NextResponse.json({ municipality });
}
