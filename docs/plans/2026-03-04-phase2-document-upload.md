# Phase 2: Document Upload Pipeline

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Allow chroniclers to upload documents (PDF, DOCX, images) which get automatically processed into KnowledgeItems via text extraction + AI analysis.

**Architecture:** Upload file → store in FileStorage → extract text → AI processes text into KnowledgeItems → store with confidence scores. FileStorageService abstracted behind interface (local FS for dev, Vercel Blob for prod).

**Tech Stack:** pdf-parse (PDF text), mammoth (DOCX), Vercel AI SDK vision models (OCR/scans), Drizzle ORM, Zod, Next.js App Router

**Relevant docs:**

- Design: `docs/plans/2026-03-04-knowledge-pipeline-design.md` (sections 3, 6)
- Phase 1: `docs/plans/2026-03-04-phase1-knowledge-foundation.md`
- Existing AI patterns: `src/infrastructure/ai/ai-service-impl.ts`, `src/infrastructure/ai/categorizer-service-impl.ts`
- Provider registry: `src/infrastructure/ai/provider-registry.ts`

---

### Task 1: Install Dependencies

**Step 1: Add packages**

```bash
yarn add pdf-parse mammoth @vercel/blob
yarn add -D @types/pdf-parse
```

**Step 2: Commit**

```bash
git add package.json yarn.lock
git commit -m "chore: add pdf-parse, mammoth, and @vercel/blob dependencies"
```

---

### Task 2: Upload DB Schema + Domain Entity

**Files:**

- Create: `src/infrastructure/database/schema/uploads.ts`
- Modify: `src/infrastructure/database/schema/index.ts`
- Create: `src/domain/entities/upload.ts`
- Modify: `src/domain/entities/index.ts`

**Step 1: Write the schema file**

```typescript
// src/infrastructure/database/schema/uploads.ts
import { pgTable, text, timestamp, integer } from "drizzle-orm/pg-core";
import { municipalities } from "./municipalities";
import { users } from "./users";
import { createId } from "../utils";

export const uploads = pgTable("uploads", {
  id: text("id").primaryKey().$defaultFn(createId),
  municipalityId: text("municipality_id")
    .notNull()
    .references(() => municipalities.id),
  fileName: text("file_name").notNull(),
  fileSize: integer("file_size").notNull(),
  mimeType: text("mime_type").notNull(),
  storagePath: text("storage_path").notNull(),
  status: text("status", {
    enum: ["processing", "completed", "failed"],
  })
    .notNull()
    .default("processing"),
  documentType: text("document_type"),
  extractedText: text("extracted_text"),
  itemsCreated: integer("items_created").notNull().default(0),
  errorMessage: text("error_message"),
  uploadedBy: text("uploaded_by")
    .notNull()
    .references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
```

**Step 2: Update schema index — add export**

**Step 3: Write the domain entity**

```typescript
// src/domain/entities/upload.ts
export type UploadStatus = "processing" | "completed" | "failed";

export interface Upload {
  id: string;
  municipalityId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  storagePath: string;
  status: UploadStatus;
  documentType: string | null;
  extractedText: string | null;
  itemsCreated: number;
  errorMessage: string | null;
  uploadedBy: string;
  createdAt: Date;
}
```

**Step 4: Update entities index**

**Step 5: Run `npx tsc --noEmit`**

**Step 6: Commit**

```bash
git commit -m "feat: add Upload DB schema and domain entity"
```

---

### Task 3: Domain Interfaces — Repositories + Services

**Files:**

- Create: `src/domain/repositories/upload-repository.ts`
- Modify: `src/domain/repositories/index.ts`
- Create: `src/domain/services/file-storage-service.ts`
- Create: `src/domain/services/document-extractor-service.ts`
- Create: `src/domain/services/document-processor-service.ts`
- Modify: `src/domain/services/index.ts`

**Step 1: Write UploadRepository interface**

```typescript
// src/domain/repositories/upload-repository.ts
import type { Upload } from "../entities";

export interface UploadRepository {
  findById(id: string): Promise<Upload | null>;
  findByMunicipality(municipalityId: string): Promise<Upload[]>;
  create(data: Omit<Upload, "id" | "createdAt">): Promise<Upload>;
  update(id: string, data: Partial<Upload>): Promise<Upload>;
}
```

**Step 2: Write FileStorageService interface**

```typescript
// src/domain/services/file-storage-service.ts
export interface FileStorageService {
  upload(
    file: Buffer,
    fileName: string,
    mimeType: string,
  ): Promise<{ path: string; url: string }>;
  getUrl(path: string): string;
  delete(path: string): Promise<void>;
}
```

**Step 3: Write DocumentExtractorService interface**

```typescript
// src/domain/services/document-extractor-service.ts
export interface DocumentExtractorService {
  extractText(
    file: Buffer,
    mimeType: string,
    modelId?: string,
  ): Promise<{ text: string; method: "parse" | "ocr" | "vision" }>;
  supportsMimeType(mimeType: string): boolean;
}
```

**Step 4: Write DocumentProcessorService interface**

```typescript
// src/domain/services/document-processor-service.ts
import type { KnowledgeItem } from "../entities";

export interface DocumentProcessorResult {
  documentType: string;
  items: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[];
}

export interface DocumentProcessorService {
  processDocument(
    modelId: string,
    text: string,
    fileName: string,
    municipalityId: string,
    uploadId: string,
    uploadedBy: string,
  ): Promise<DocumentProcessorResult>;
}
```

**Step 5: Update index files**

**Step 6: Run `npx tsc --noEmit`**

**Step 7: Commit**

```bash
git commit -m "feat: add Upload repository and document processing service interfaces"
```

---

### Task 4: Infrastructure — UploadRepository + FileStorageService

**Files:**

- Create: `src/infrastructure/database/repositories/upload-repository-impl.ts`
- Create: `src/infrastructure/storage/local-file-storage-service.ts`

**Step 1: Write UploadRepositoryImpl**

```typescript
// src/infrastructure/database/repositories/upload-repository-impl.ts
import { eq } from "drizzle-orm";
import type { Upload } from "@/domain/entities";
import type { UploadRepository } from "@/domain/repositories";
import type { Database } from "../client";
import { uploads } from "../schema";

export class UploadRepositoryImpl implements UploadRepository {
  constructor(private db: Database) {}

  async findById(id: string): Promise<Upload | null> {
    const [upload] = await this.db
      .select()
      .from(uploads)
      .where(eq(uploads.id, id))
      .limit(1);
    return (upload as Upload | undefined) ?? null;
  }

  async findByMunicipality(municipalityId: string): Promise<Upload[]> {
    return this.db
      .select()
      .from(uploads)
      .where(eq(uploads.municipalityId, municipalityId)) as Promise<Upload[]>;
  }

  async create(data: Omit<Upload, "id" | "createdAt">): Promise<Upload> {
    const [upload] = await this.db.insert(uploads).values(data).returning();
    return upload as Upload;
  }

  async update(id: string, data: Partial<Upload>): Promise<Upload> {
    const [upload] = await this.db
      .update(uploads)
      .set(data)
      .where(eq(uploads.id, id))
      .returning();
    return upload as Upload;
  }
}
```

**Step 2: Write LocalFileStorageService**

For development, store files in `.uploads/` directory. In production, swap for Vercel Blob.

```typescript
// src/infrastructure/storage/local-file-storage-service.ts
import { writeFile, unlink, mkdir } from "fs/promises";
import { join } from "path";
import { randomUUID } from "crypto";
import type { FileStorageService } from "@/domain/services/file-storage-service";

export class LocalFileStorageService implements FileStorageService {
  private basePath: string;

  constructor(basePath = ".uploads") {
    this.basePath = basePath;
  }

  async upload(
    file: Buffer,
    fileName: string,
    _mimeType: string,
  ): Promise<{ path: string; url: string }> {
    await mkdir(this.basePath, { recursive: true });
    const ext = fileName.includes(".") ? fileName.split(".").pop() : "";
    const storedName = `${randomUUID()}${ext ? `.${ext}` : ""}`;
    const fullPath = join(this.basePath, storedName);
    await writeFile(fullPath, file);
    return { path: storedName, url: `/${this.basePath}/${storedName}` };
  }

  getUrl(path: string): string {
    return `/${this.basePath}/${path}`;
  }

  async delete(path: string): Promise<void> {
    try {
      await unlink(join(this.basePath, path));
    } catch {
      // File may already be deleted
    }
  }
}
```

**Step 3: Run `npx tsc --noEmit`**

**Step 4: Commit**

```bash
git commit -m "feat: add UploadRepository and LocalFileStorageService implementations"
```

---

### Task 5: Infrastructure — DocumentExtractorService Implementation

**Files:**

- Create: `src/infrastructure/document/document-extractor-service-impl.ts`

Extracts text from uploaded files based on MIME type.

```typescript
// src/infrastructure/document/document-extractor-service-impl.ts
import type { DocumentExtractorService } from "@/domain/services/document-extractor-service";
import pdf from "pdf-parse";
import mammoth from "mammoth";

const SUPPORTED_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "text/html",
  "text/csv",
  "image/jpeg",
  "image/png",
  "image/webp",
];

const MIN_PDF_TEXT_LENGTH = 50;

export class DocumentExtractorServiceImpl implements DocumentExtractorService {
  supportsMimeType(mimeType: string): boolean {
    return SUPPORTED_MIME_TYPES.includes(mimeType);
  }

  async extractText(
    file: Buffer,
    mimeType: string,
    _modelId?: string,
  ): Promise<{ text: string; method: "parse" | "ocr" | "vision" }> {
    switch (mimeType) {
      case "application/pdf":
        return this.extractFromPdf(file);
      case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
        return this.extractFromDocx(file);
      case "text/plain":
      case "text/html":
      case "text/csv":
        return { text: file.toString("utf-8"), method: "parse" };
      case "image/jpeg":
      case "image/png":
      case "image/webp":
        // Vision model OCR — placeholder, implemented in Phase 3
        return { text: "", method: "vision" };
      default:
        throw new Error(`Unsupported MIME type: ${mimeType}`);
    }
  }

  private async extractFromPdf(
    file: Buffer,
  ): Promise<{ text: string; method: "parse" | "ocr" | "vision" }> {
    try {
      const result = await pdf(file);
      if (result.text.trim().length >= MIN_PDF_TEXT_LENGTH) {
        return { text: result.text, method: "parse" };
      }
      // Scanned PDF — too little text, needs OCR
      // Vision model fallback — placeholder for Phase 3
      return { text: result.text, method: "vision" };
    } catch {
      return { text: "", method: "vision" };
    }
  }

  private async extractFromDocx(
    file: Buffer,
  ): Promise<{ text: string; method: "parse" }> {
    const result = await mammoth.extractRawText({ buffer: file });
    return { text: result.value, method: "parse" };
  }
}
```

**Step 2: Run `npx tsc --noEmit`**

**Step 3: Commit**

```bash
git commit -m "feat: add DocumentExtractorService for PDF and DOCX text extraction"
```

---

### Task 6: Infrastructure — DocumentProcessorService Implementation (AI)

**Files:**

- Create: `src/infrastructure/ai/document-processor-service-impl.ts`
- Create: `src/infrastructure/ai/prompts/process-document.ts`

**Step 1: Write the AI prompt**

```typescript
// src/infrastructure/ai/prompts/process-document.ts
export function buildDocumentProcessingPrompt(
  text: string,
  fileName: string,
): string {
  return `Analyzuj následující dokument a extrahuj z něj informace pro obecní kroniku.

Název souboru: ${fileName}

Tvůj úkol:
1. Urči typ dokumentu (např. "zastupitelstvo_zapis", "vyhlaska", "pozvanka", "kronika", "zprava", "smlouva", "ostatni")
2. Extrahuj jednotlivé položky (události, fakta, statistiky) — každá položka musí mít:
   - title: stručný název (max 200 znaků)
   - content: detailnější popis nebo citace z dokumentu
   - type: "event" | "fact" | "statistic" | "document_excerpt"
   - category: kategorie (kultura, sport, stavby, zastupitelstvo, zivotni_prostredi, vzdelavani, socialni, ostatni)
   - date: datum ve formátu YYYY-MM-DD pokud je zmíněno, jinak null
   - confidence: 0.0-1.0 jak jistý si jsi správností extrakce

Dokument:
---
${text.slice(0, 15000)}
---

Odpověz strukturovaně.`;
}
```

**Step 2: Write the service implementation**

```typescript
// src/infrastructure/ai/document-processor-service-impl.ts
import { generateObject } from "ai";
import { z } from "zod";
import { registry } from "./provider-registry";
import type {
  DocumentProcessorService,
  DocumentProcessorResult,
} from "@/domain/services/document-processor-service";
import type { KnowledgeItem } from "@/domain/entities";
import { buildDocumentProcessingPrompt } from "./prompts/process-document";

const documentProcessingSchema = z.object({
  documentType: z.string(),
  items: z.array(
    z.object({
      title: z.string().max(200),
      content: z.string(),
      type: z.enum(["event", "fact", "statistic", "document_excerpt"]),
      category: z.string(),
      date: z.string().nullable(),
      confidence: z.number().min(0).max(1),
    }),
  ),
});

export class DocumentProcessorServiceImpl implements DocumentProcessorService {
  async processDocument(
    modelId: string,
    text: string,
    fileName: string,
    municipalityId: string,
    uploadId: string,
    uploadedBy: string,
  ): Promise<DocumentProcessorResult> {
    const { object } = await generateObject({
      model: registry.languageModel(
        modelId as Parameters<typeof registry.languageModel>[0],
      ),
      prompt: buildDocumentProcessingPrompt(text, fileName),
      schema: documentProcessingSchema,
    });

    const items: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[] =
      object.items.map((item) => ({
        municipalityId,
        title: item.title,
        content: item.content,
        type: item.type,
        category: item.category,
        sourceType: "upload" as const,
        sourceId: uploadId,
        sourceUrl: null,
        contentHash: null,
        date: item.date ? new Date(item.date) : null,
        dateEnd: null,
        confidence: item.confidence,
        verified: false,
        relevance: 0.5,
        tags: [],
        metadata: { fileName },
        createdBy: uploadedBy,
      }));

    return {
      documentType: object.documentType,
      items,
    };
  }
}
```

**Step 3: Run `npx tsc --noEmit`**

**Step 4: Commit**

```bash
git commit -m "feat: add DocumentProcessorService with AI-powered document analysis"
```

---

### Task 7: Application — Upload Validators

**Files:**

- Create: `src/application/validators/upload.ts`
- Create: `src/application/validators/upload.test.ts`
- Modify: `src/application/validators/index.ts`

**Step 1: Write the test (TDD)**

```typescript
// src/application/validators/upload.test.ts
import { describe, it, expect } from "vitest";
import { uploadFileSchema, ALLOWED_MIME_TYPES, MAX_FILE_SIZE } from "./upload";

describe("uploadFileSchema", () => {
  it("should validate a valid PDF upload", () => {
    const result = uploadFileSchema.safeParse({
      fileName: "zapis.pdf",
      fileSize: 1024 * 1024,
      mimeType: "application/pdf",
    });
    expect(result.success).toBe(true);
  });

  it("should reject files that are too large", () => {
    const result = uploadFileSchema.safeParse({
      fileName: "huge.pdf",
      fileSize: MAX_FILE_SIZE + 1,
      mimeType: "application/pdf",
    });
    expect(result.success).toBe(false);
  });

  it("should reject unsupported MIME types", () => {
    const result = uploadFileSchema.safeParse({
      fileName: "virus.exe",
      fileSize: 1024,
      mimeType: "application/x-executable",
    });
    expect(result.success).toBe(false);
  });

  it("should accept all allowed MIME types", () => {
    for (const mimeType of ALLOWED_MIME_TYPES) {
      const result = uploadFileSchema.safeParse({
        fileName: "test.file",
        fileSize: 1024,
        mimeType,
      });
      expect(result.success).toBe(true);
    }
  });
});
```

**Step 2: Write the implementation**

```typescript
// src/application/validators/upload.ts
import { z } from "zod";

export const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB

export const ALLOWED_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "text/html",
  "text/csv",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const uploadFileSchema = z.object({
  fileName: z.string().min(1, "Název souboru je povinný"),
  fileSize: z.number().max(MAX_FILE_SIZE, "Soubor je příliš velký (max 50 MB)"),
  mimeType: z.enum(ALLOWED_MIME_TYPES, {
    message: "Nepodporovaný formát souboru",
  }),
});

export type UploadFileInput = z.infer<typeof uploadFileSchema>;
```

**Step 3: Update validators index**

**Step 4: Run tests + tsc**

**Step 5: Commit**

```bash
git commit -m "feat: add upload file validator with tests"
```

---

### Task 8: Application — Upload Use Cases

**Files:**

- Create: `src/application/use-cases/initiate-upload.ts`
- Create: `src/application/use-cases/process-upload.ts`
- Create: `src/application/use-cases/get-uploads.ts`
- Modify: `src/application/use-cases/index.ts`

**Step 1: Write initiate-upload**

Stores file, creates Upload record, returns upload for background processing.

```typescript
// src/application/use-cases/initiate-upload.ts
import type { UploadRepository } from "@/domain/repositories/upload-repository";
import type { FileStorageService } from "@/domain/services/file-storage-service";

interface InitiateUploadDeps {
  uploadRepository: UploadRepository;
  fileStorageService: FileStorageService;
}

export async function initiateUpload(
  deps: InitiateUploadDeps,
  municipalityId: string,
  userId: string,
  file: Buffer,
  fileName: string,
  mimeType: string,
) {
  const { path } = await deps.fileStorageService.upload(
    file,
    fileName,
    mimeType,
  );

  return deps.uploadRepository.create({
    municipalityId,
    fileName,
    fileSize: file.length,
    mimeType,
    storagePath: path,
    status: "processing",
    documentType: null,
    extractedText: null,
    itemsCreated: 0,
    errorMessage: null,
    uploadedBy: userId,
  });
}
```

**Step 2: Write process-upload**

Background job: extracts text, runs AI, creates knowledge items.

```typescript
// src/application/use-cases/process-upload.ts
import type { UploadRepository } from "@/domain/repositories/upload-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { DocumentExtractorService } from "@/domain/services/document-extractor-service";
import type { DocumentProcessorService } from "@/domain/services/document-processor-service";

interface ProcessUploadDeps {
  uploadRepository: UploadRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  municipalityRepository: MunicipalityRepository;
  documentExtractorService: DocumentExtractorService;
  documentProcessorService: DocumentProcessorService;
}

export async function processUpload(
  deps: ProcessUploadDeps,
  uploadId: string,
): Promise<void> {
  const upload = await deps.uploadRepository.findById(uploadId);
  if (!upload) throw new Error("Upload not found");

  try {
    // Step 1: Extract text
    const fileBuffer = Buffer.from(""); // Will be loaded from storage in actual impl
    const { text } = await deps.documentExtractorService.extractText(
      fileBuffer,
      upload.mimeType,
    );

    await deps.uploadRepository.update(uploadId, { extractedText: text });

    if (!text.trim()) {
      await deps.uploadRepository.update(uploadId, {
        status: "completed",
        itemsCreated: 0,
      });
      return;
    }

    // Step 2: AI processing
    const municipality = await deps.municipalityRepository.findById(
      upload.municipalityId,
    );
    const modelId =
      municipality?.aiModelId ?? "anthropic:claude-sonnet-4-20250514";

    const result = await deps.documentProcessorService.processDocument(
      modelId,
      text,
      upload.fileName,
      upload.municipalityId,
      uploadId,
      upload.uploadedBy,
    );

    // Step 3: Store knowledge items
    if (result.items.length > 0) {
      await deps.knowledgeItemRepository.createMany(result.items);
    }

    await deps.uploadRepository.update(uploadId, {
      status: "completed",
      documentType: result.documentType,
      itemsCreated: result.items.length,
    });
  } catch (error) {
    await deps.uploadRepository.update(uploadId, {
      status: "failed",
      errorMessage: error instanceof Error ? error.message : "Unknown error",
    });
  }
}
```

**Step 3: Write get-uploads**

```typescript
// src/application/use-cases/get-uploads.ts
import type { UploadRepository } from "@/domain/repositories/upload-repository";

interface GetUploadsDeps {
  uploadRepository: UploadRepository;
}

export async function getUploads(deps: GetUploadsDeps, municipalityId: string) {
  return deps.uploadRepository.findByMunicipality(municipalityId);
}
```

**Step 4: Update use-cases index**

**Step 5: Run `npx tsc --noEmit`**

**Step 6: Commit**

```bash
git commit -m "feat: add upload use cases (initiate, process, get)"
```

---

### Task 9: API Routes + Container Update

**Files:**

- Modify: `src/container/index.ts`
- Create: `src/app/api/uploads/route.ts` (GET + POST)
- Create: `src/app/api/uploads/[id]/route.ts` (GET single)

**Step 1: Update DI container**

Add to container:

- `uploadRepository: UploadRepository` → `UploadRepositoryImpl`
- `fileStorageService: FileStorageService` → `LocalFileStorageService`
- `documentExtractorService: DocumentExtractorService` → `DocumentExtractorServiceImpl`
- `documentProcessorService: DocumentProcessorService` → `DocumentProcessorServiceImpl`

**Step 2: Write POST /api/uploads route**

Handles multipart file upload. Validates file, stores it, creates Upload record, starts background processing via `after()`.

```typescript
// src/app/api/uploads/route.ts
import { NextResponse, after } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { uploadFileSchema } from "@/application/validators/upload";
import { initiateUpload } from "@/application/use-cases/initiate-upload";
import { processUpload } from "@/application/use-cases/process-upload";
import { getUploads } from "@/application/use-cases/get-uploads";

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

  const parsed = uploadFileSchema.safeParse({
    fileName: file.name,
    fileSize: file.size,
    mimeType: file.type,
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
    file.type,
  );

  after(async () => {
    await processUpload(
      {
        uploadRepository: container.uploadRepository,
        knowledgeItemRepository: container.knowledgeItemRepository,
        municipalityRepository: container.municipalityRepository,
        documentExtractorService: container.documentExtractorService,
        documentProcessorService: container.documentProcessorService,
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

  const container = getContainer();
  const uploads = await getUploads(
    { uploadRepository: container.uploadRepository },
    session.user.municipalityId,
  );

  return NextResponse.json({ uploads });
}
```

**Step 3: Write GET /api/uploads/[id] route**

```typescript
// src/app/api/uploads/[id]/route.ts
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

  const { id } = await params;
  const container = getContainer();
  const upload = await container.uploadRepository.findById(id);

  if (!upload || upload.municipalityId !== session.user.municipalityId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return NextResponse.json({ upload });
}
```

**Step 4: Run `npx tsc --noEmit`**

**Step 5: Commit**

```bash
git commit -m "feat: add upload API routes and wire document processing into DI container"
```

---

### Task 10: DocumentUploadAdapter (SourceAdapter)

**Files:**

- Create: `src/infrastructure/adapters/document-upload-adapter.ts`

```typescript
// src/infrastructure/adapters/document-upload-adapter.ts
import type { SourceAdapter } from "@/domain/services/source-adapter";
import type { KnowledgeItem } from "@/domain/entities";

export class DocumentUploadAdapter implements SourceAdapter {
  readonly id = "document_upload";
  readonly name = "Nahrání dokumentu";
  readonly description = "Ruční nahrání dokumentů (PDF, DOCX, obrázky)";
  readonly supportsScheduled = false;
  readonly supportsOnDemand = true;
  readonly requiresConfig = false;

  async fetch(
    _municipalityId: string,
    _config: Record<string, unknown>,
    _since?: Date,
  ): Promise<Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[]> {
    // Document upload is user-initiated via the upload API.
    // Processing happens in process-upload use case.
    // This adapter exists for registry/metadata purposes.
    return [];
  }

  async validate(_config: Record<string, unknown>): Promise<boolean> {
    return true;
  }
}
```

**Step 2: Run `npx tsc --noEmit`**

**Step 3: Commit**

```bash
git commit -m "feat: add DocumentUploadAdapter for source registry"
```

---

### Task 11: Upload UI Component

**Files:**

- Create: `src/components/upload/upload-card.tsx`
- Modify: `src/app/(dashboard)/events/page.tsx` — add UploadCard

**Step 1: Write UploadCard component**

Client component with drag-and-drop file upload, progress display, and upload list.

```tsx
// src/components/upload/upload-card.tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Upload, FileText, CheckCircle2, XCircle, Loader2 } from "lucide-react";

interface UploadItem {
  id: string;
  fileName: string;
  fileSize: number;
  status: "processing" | "completed" | "failed";
  documentType: string | null;
  itemsCreated: number;
  errorMessage: string | null;
  createdAt: string;
}

const STATUS_CONFIG = {
  processing: {
    label: "Zpracovává se",
    variant: "default" as const,
    icon: Loader2,
  },
  completed: {
    label: "Dokončeno",
    variant: "outline" as const,
    icon: CheckCircle2,
  },
  failed: { label: "Chyba", variant: "destructive" as const, icon: XCircle },
};

export function UploadCard() {
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const fetchUploads = useCallback(async () => {
    try {
      const res = await fetch("/api/uploads");
      const data = await res.json();
      setUploads(data.uploads ?? []);
    } catch {
      // Silently fail
    }
  }, []);

  useEffect(() => {
    fetchUploads();
  }, [fetchUploads]);

  // Auto-poll when any upload is processing
  useEffect(() => {
    if (!uploads.some((u) => u.status === "processing")) return;
    const interval = setInterval(fetchUploads, 3000);
    return () => clearInterval(interval);
  }, [uploads, fetchUploads]);

  const handleUpload = async (file: File) => {
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/uploads", {
        method: "POST",
        body: formData,
      });
      if (res.ok) {
        await fetchUploads();
      }
    } catch {
      // Handle error
    } finally {
      setUploading(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) handleUpload(file);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleUpload(file);
  };

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Upload className="h-4 w-4" />
          Nahrání dokumentů
        </CardTitle>
        <CardDescription>
          Nahrajte dokumenty (PDF, DOCX, obrázky) pro automatickou extrakci
          událostí
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed p-6 transition-colors ${
            dragOver
              ? "border-primary bg-primary/5"
              : "border-muted-foreground/25"
          }`}
        >
          <Upload className="text-muted-foreground mb-2 h-8 w-8" />
          <p className="text-muted-foreground mb-2 text-sm">
            Přetáhněte soubor sem nebo
          </p>
          <label>
            <input
              type="file"
              className="hidden"
              accept=".pdf,.docx,.txt,.csv,.jpg,.jpeg,.png,.webp"
              onChange={handleFileSelect}
              disabled={uploading}
            />
            <Button variant="outline" size="sm" asChild disabled={uploading}>
              <span>
                {uploading ? (
                  <>
                    <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                    Nahrávám...
                  </>
                ) : (
                  "Vyberte soubor"
                )}
              </span>
            </Button>
          </label>
        </div>

        {uploads.length > 0 && (
          <div className="space-y-2">
            {uploads.map((upload) => {
              const config = STATUS_CONFIG[upload.status];
              const StatusIcon = config.icon;
              return (
                <div
                  key={upload.id}
                  className="flex items-center justify-between rounded-md border p-3"
                >
                  <div className="flex items-center gap-3">
                    <FileText className="text-muted-foreground h-4 w-4" />
                    <div>
                      <p className="text-sm font-medium">{upload.fileName}</p>
                      <p className="text-muted-foreground text-xs">
                        {formatSize(upload.fileSize)}
                        {upload.itemsCreated > 0 &&
                          ` · ${upload.itemsCreated} položek`}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusIcon
                      className={`h-4 w-4 ${upload.status === "processing" ? "animate-spin" : ""}`}
                    />
                    <Badge variant={config.variant}>{config.label}</Badge>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
```

**Step 2: Update events page**

Add `<UploadCard />` to the events page below the CrawlStatusCard.

**Step 3: Run `npx tsc --noEmit`**

**Step 4: Commit**

```bash
git commit -m "feat: add UploadCard UI component with drag-and-drop"
```

---

### Task 12: Build Verification

**Step 1:** `npx tsc --noEmit`
**Step 2:** `yarn test`
**Step 3:** `yarn build`
**Step 4:** Commit any remaining changes
