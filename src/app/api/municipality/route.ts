import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { DEFAULT_WRITING_MODEL_ID } from "@/lib/constants";

const updateMunicipalitySchema = z.object({
  name: z.string().min(1).max(200).optional(),
  cisObce: z
    .string()
    .regex(/^\d{6}$/)
    .optional()
    .or(z.literal("")),
  nutsOkres: z
    .string()
    .regex(/^CZ\d{4}$/)
    .optional()
    .or(z.literal("")),
  websiteUrl: z.string().url().max(500).optional().or(z.literal("")),
  munipolisSlug: z
    .string()
    .max(100)
    .regex(/^[a-z0-9-]+$/)
    .optional()
    .or(z.literal("")),
  aiModelId: z.string().max(100).optional().or(z.literal("")),
});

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
  const municipality = await container.municipalityRepository.findById(
    session.user.municipalityId,
  );

  if (!municipality) {
    return NextResponse.json(
      { error: "Municipality not found" },
      { status: 404 },
    );
  }

  return NextResponse.json({
    municipality,
    defaultAiModelId: DEFAULT_WRITING_MODEL_ID,
  });
}

export async function PATCH(request: Request) {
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
