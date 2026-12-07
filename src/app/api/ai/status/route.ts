import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { getDefaultAiModelId } from "@/lib/default-ai-model";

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

  const modelId = municipality?.aiModelId ?? getDefaultAiModelId();
  const provider = modelId.split(":")[0];

  const hasKey =
    provider === "anthropic"
      ? !!process.env.ANTHROPIC_API_KEY
      : provider === "openai"
        ? !!process.env.OPENAI_API_KEY
        : !!(process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY);

  return NextResponse.json({
    configured: hasKey,
    provider: provider || null,
    model: modelId || null,
  });
}
