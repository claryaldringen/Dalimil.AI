import { NextResponse, after } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { processStyleReference } from "@/application/use-cases/process-style-reference";
import { getDefaultAiModelId } from "@/lib/default-ai-model";

export async function POST(request: Request) {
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
  const municipalityId = session.user.municipalityId;
  const formData = await request.formData();
  const file = formData.get("file") as File | null;

  if (!file) {
    return NextResponse.json({ error: "No file provided" }, { status: 400 });
  }

  const container = getContainer();
  const buffer = Buffer.from(await file.arrayBuffer());

  // Extract text and HTML synchronously before returning
  let rawText: string;
  let html: string | null = null;
  try {
    const result = await container.documentExtractorService.extractText(
      buffer,
      file.type,
    );
    rawText = result.text;
    html = await container.documentExtractorService.extractHtml(
      buffer,
      file.type,
    );
  } catch {
    return NextResponse.json(
      { error: "Nepodařilo se extrahovat text z dokumentu" },
      { status: 422 },
    );
  }

  if (!rawText.trim()) {
    return NextResponse.json(
      { error: "Dokument neobsahuje čitelný text" },
      { status: 422 },
    );
  }

  // Get municipality's AI model
  const municipality =
    await container.municipalityRepository.findById(municipalityId);
  const modelId = municipality?.aiModelId ?? getDefaultAiModelId();

  // Mark as processing and return immediately
  await container.municipalityRepository.update(municipalityId, {
    styleProcessingStep: "extracting",
    styleProcessingDetail: null,
  });

  // Pass PDF buffer for outline-based section extraction
  const pdfBuffer = file.type === "application/pdf" ? buffer : null;

  // Process in background
  after(async () => {
    await processStyleReference(
      {
        municipalityRepository: container.municipalityRepository,
        styleProfileService: container.styleProfileService,
      },
      municipalityId,
      rawText,
      modelId,
      html,
      pdfBuffer,
    );
  });

  return NextResponse.json({ success: true });
}

export async function DELETE() {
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
  await container.municipalityRepository.update(session.user.municipalityId, {
    chronicleStyleText: null,
    styleProcessingStep: null,
    styleProcessingDetail: null,
  });

  return NextResponse.json({ success: true });
}
