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

  // Verify the entry belongs to the user's municipality
  const entry = await container.chronicleEntryRepository.findById(id);
  if (!entry || entry.municipalityId !== session.user.municipalityId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const generations = await container.aiGenerationRepository.findByEntry(id);
  const generation = generations[0] ?? null;

  if (!generation) {
    return NextResponse.json({ generation: null });
  }

  return NextResponse.json({
    generation: {
      prompt: generation.prompt,
      model: generation.model,
      tokensUsed: generation.tokensUsed,
      durationMs: generation.durationMs,
      createdAt: generation.createdAt,
    },
  });
}
