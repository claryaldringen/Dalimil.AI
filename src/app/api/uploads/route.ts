import { NextResponse } from "next/server";
import { afterResponse } from "@/app/api/_lib/keep-alive";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import {
  resolveMimeType,
  uploadFileSchema,
} from "@/application/validators/upload";
import { initiateUpload } from "@/application/use-cases/initiate-upload";
import { processUpload } from "@/application/use-cases/process-upload";
import { sessionMember } from "@/app/api/_lib/session";
import { withUsageScope } from "@/lib/usage-scope";

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const formData = await request.formData();
  const file = formData.get("file") as File | null;
  if (!file) {
    return NextResponse.json({ error: "No file provided" }, { status: 400 });
  }
  const requested = formData.get("municipalityId");
  const municipalityId = typeof requested === "string" ? requested : "";
  if (!municipalityId) {
    return NextResponse.json({ error: "Chybí obec" }, { status: 400 });
  }
  const member = await sessionMember(municipalityId);
  if (!member.ok) return member.response;
  // The chronicle year the file was attached for, when there is one.
  const yearField = Number(formData.get("year"));
  const year =
    Number.isInteger(yearField) && yearField >= 1000 && yearField <= 2999
      ? yearField
      : null;

  const mimeType = resolveMimeType(file.name, file.type);
  const parsed = uploadFileSchema.safeParse({
    fileName: file.name,
    fileSize: file.size,
    mimeType,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }

  const container = getContainer();
  // The chronicle the file was attached in: reading it is that chronicle's
  // cost – only a chronicle of this municipality.
  const chronicleField = formData.get("chronicleId");
  const chronicle =
    typeof chronicleField === "string" && chronicleField
      ? await container.chronicleEntryRepository.findById(chronicleField)
      : null;
  const chronicleEntryId =
    chronicle?.municipalityId === municipalityId ? chronicle.id : null;
  const buffer = Buffer.from(await file.arrayBuffer());

  const upload = await initiateUpload(
    {
      uploadRepository: container.uploadRepository,
      fileStorageService: container.fileStorageService,
    },
    municipalityId,
    member.userId,
    buffer,
    file.name,
    parsed.data.mimeType,
  );

  afterResponse(() =>
    withUsageScope(
      {
        userId: member.userId,
        municipalityId,
        chronicleEntryId,
        purpose: "document",
      },
      () =>
        processUpload(
          {
            uploadRepository: container.uploadRepository,
            knowledgeItemRepository: container.knowledgeItemRepository,
            municipalityRepository: container.municipalityRepository,
            documentExtractorService: container.documentExtractorService,
            documentProcessorService: container.documentProcessorService,
            fileStorageService: container.fileStorageService,
          },
          upload.id,
          year,
        ),
    ),
  );

  return NextResponse.json({ upload });
}
