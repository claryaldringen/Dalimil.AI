import { firstMunicipalityId } from "@/application/access/first-municipality";
import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { isAiConfigured, resolveWritingModelId } from "@/lib/ai-models";

export async function GET() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const municipalityId = await firstMunicipalityId(
    getContainer(),
    session.user.id,
  );
  if (!municipalityId) {
    return NextResponse.json({ error: "Obec nenalezena" }, { status: 404 });
  }

  const container = getContainer();
  const municipality =
    await container.municipalityRepository.findById(municipalityId);

  // Conversations always need Claude; an OpenAI writing model also needs its key.
  const modelId = resolveWritingModelId(municipality?.aiModelId);
  const provider = modelId.split(":")[0];
  const configured =
    isAiConfigured() &&
    (provider !== "openai" || Boolean(process.env.OPENAI_API_KEY?.trim()));

  return NextResponse.json({ configured, provider, model: modelId });
}
