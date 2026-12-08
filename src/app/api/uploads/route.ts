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
import { firstMunicipalityId } from "@/application/access/first-municipality";
import { sessionMember } from "@/app/api/_lib/session";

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
  // Transitional: the old materials page sends no municipality and uses the
  // user's first one (removed with that page).
  const requested = formData.get("municipalityId");
  const municipalityId =
    typeof requested === "string" && requested
      ? requested
      : await firstMunicipalityId(getContainer(), session.user.id);
  if (!municipalityId) {
    return NextResponse.json({ error: "Chybí obec" }, { status: 400 });
  }
  const member = await sessionMember(municipalityId);
  if (!member.ok) return member.response;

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
    municipalityId,
    member.userId,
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

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // Transitional fallback to the user's first municipality, as in POST.
  const municipalityId =
    new URL(request.url).searchParams.get("municipalityId") ??
    (await firstMunicipalityId(getContainer(), session.user.id));
  if (!municipalityId) {
    return NextResponse.json({ error: "Chybí obec" }, { status: 400 });
  }
  const member = await sessionMember(municipalityId);
  if (!member.ok) return member.response;

  const container = getContainer();
  const uploads = await getUploads(
    { uploadRepository: container.uploadRepository },
    municipalityId,
  );

  return NextResponse.json({ uploads });
}
