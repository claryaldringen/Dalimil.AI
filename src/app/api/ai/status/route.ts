import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { isAiConfigured, resolveWritingModelId } from "@/lib/ai-models";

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

  // Conversations always need Claude; an OpenAI writing model also needs its key.
  const modelId = resolveWritingModelId(municipality?.aiModelId);
  const provider = modelId.split(":")[0];
  const configured =
    isAiConfigured() &&
    (provider !== "openai" || Boolean(process.env.OPENAI_API_KEY?.trim()));

  return NextResponse.json({ configured, provider, model: modelId });
}
