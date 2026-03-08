import { readFileSync } from "fs";
import { resolve, join } from "path";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";
import * as schema from "../infrastructure/database/schema";

if (!process.env.DATABASE_URL) {
  try {
    const envPath = resolve(process.cwd(), ".env.local");
    const envContent = readFileSync(envPath, "utf-8");
    for (const line of envContent.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIndex = trimmed.indexOf("=");
      if (eqIndex === -1) continue;
      const key = trimmed.slice(0, eqIndex);
      const value = trimmed.slice(eqIndex + 1);
      if (!process.env[key]) {
        process.env[key] = value;
      }
    }
  } catch {
    // ignore
  }
}

const db = drizzle(process.env.DATABASE_URL!, { schema });
const UPLOADS_DIR = ".uploads";

async function extractText(
  filePath: string,
  mimeType: string,
): Promise<string> {
  const file = readFileSync(filePath);

  if (mimeType === "application/pdf") {
    const parser = new PDFParse({ data: new Uint8Array(file) });
    try {
      const result = await parser.getText();
      return result.text;
    } finally {
      await parser.destroy();
    }
  }

  if (
    mimeType ===
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    const result = await mammoth.extractRawText({ buffer: file });
    return result.value;
  }

  return file.toString("utf-8");
}

async function main() {
  const uploads = await db
    .select()
    .from(schema.uploads)
    .where(eq(schema.uploads.itemsCreated, 0));

  console.log(`Found ${uploads.length} uploads with 0 items created`);

  for (const upload of uploads) {
    const filePath = join(UPLOADS_DIR, upload.storagePath);

    // Extract text from file
    let text: string;
    try {
      text = await extractText(filePath, upload.mimeType);
    } catch (err) {
      console.log(`Failed to extract text from ${upload.fileName}:`, err);
      continue;
    }

    if (!text.trim()) {
      console.log(`No text in ${upload.fileName}`);
      continue;
    }

    console.log(`Extracted ${text.length} chars from ${upload.fileName}`);

    // Update extracted text in upload
    await db
      .update(schema.uploads)
      .set({ extractedText: text })
      .where(eq(schema.uploads.id, upload.id));

    // Create knowledge item
    const titleFromName = upload.fileName
      .replace(/\.[^.]+$/, "")
      .replace(/\.[^.]+$/, "") // remove double extension
      .replace(/[-_]/g, " ");

    const truncatedContent =
      text.length > 10000 ? text.slice(0, 10000) + "\n\n[...zkráceno]" : text;

    await db.insert(schema.knowledgeItems).values({
      municipalityId: upload.municipalityId,
      title: titleFromName,
      content: truncatedContent,
      type: "document_excerpt",
      category: null,
      sourceType: "upload",
      sourceId: upload.id,
      sourceUrl: null,
      contentHash: null,
      date: null,
      dateEnd: null,
      confidence: 0.5,
      verified: false,
      relevance: 0.5,
      tags: [],
      metadata: { fileName: upload.fileName },
      createdBy: upload.uploadedBy,
    });

    await db
      .update(schema.uploads)
      .set({ itemsCreated: 1, documentType: "raw_excerpt" })
      .where(eq(schema.uploads.id, upload.id));

    console.log(`Created knowledge item: "${titleFromName}"`);
  }

  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
