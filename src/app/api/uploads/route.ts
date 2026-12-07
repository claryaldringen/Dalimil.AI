import { NextResponse, after } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import {
  resolveMimeType,
  uploadFileSchema,
} from "@/application/validators/upload";
import { initiateUpload } from "@/application/use-cases/initiate-upload";
import { processUpload } from "@/application/use-cases/process-upload";
import { getUploads } from "@/application/use-cases/get-uploads";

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

  const formData = await request.formData();
  const file = formData.get("file") as File | null;
  if (!file) {
    return NextResponse.json({ error: "No file provided" }, { status: 400 });
  }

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
  const buffer = Buffer.from(await file.arrayBuffer());

  const upload = await initiateUpload(
    {
      uploadRepository: container.uploadRepository,
      fileStorageService: container.fileStorageService,
    },
    session.user.municipalityId,
    session.user.id,
    buffer,
    file.name,
    parsed.data.mimeType,
  );

  after(async () => {
    await processUpload(
      {
        uploadRepository: container.uploadRepository,
        knowledgeItemRepository: container.knowledgeItemRepository,
        municipalityRepository: container.municipalityRepository,
        documentExtractorService: container.documentExtractorService,
        documentProcessorService: container.documentProcessorService,
        fileStorageService: container.fileStorageService,
      },
      upload.id,
    );
  });

  return NextResponse.json({ upload });
}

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
  const uploads = await getUploads(
    { uploadRepository: container.uploadRepository },
    session.user.municipalityId,
  );

  return NextResponse.json({ uploads });
}
