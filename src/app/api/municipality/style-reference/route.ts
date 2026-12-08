import { firstMunicipalityId } from "@/application/access/first-municipality";
import { NextResponse, after } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { processStyleReference } from "@/application/use-cases/process-style-reference";
import { HELPER_MODEL_ID } from "@/lib/constants";

export async function POST(request: Request) {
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

  // Style analysis extracts, it does not write: helper model.
  const modelId = HELPER_MODEL_ID;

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
  const municipalityId = await firstMunicipalityId(
    getContainer(),
    session.user.id,
  );
  if (!municipalityId) {
    return NextResponse.json({ error: "Obec nenalezena" }, { status: 404 });
  }

  const container = getContainer();
  await container.municipalityRepository.update(municipalityId, {
    chronicleStyleText: null,
    styleProcessingStep: null,
    styleProcessingDetail: null,
  });

  return NextResponse.json({ success: true });
}
