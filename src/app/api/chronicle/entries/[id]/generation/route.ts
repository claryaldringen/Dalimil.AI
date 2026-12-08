import { NextResponse } from "next/server";
import { sessionChronicle } from "@/app/api/_lib/session";
import { getContainer } from "@/container";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const access = await sessionChronicle(id);
  if (!access.ok) return access.response;
  const container = getContainer();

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
