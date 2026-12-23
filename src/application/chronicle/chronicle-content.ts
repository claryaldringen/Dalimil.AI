import type {
  KnowledgeItemRepository,
  UploadRepository,
} from "@/domain/repositories";
import type { DocumentProcessorService } from "@/domain/services/document-processor-service";
import { OLDER_CHRONICLE_DOCUMENT_TYPE } from "@/domain/entities";
import { HELPER_MODEL_ID } from "@/lib/constants";
import { withUsageScope } from "@/lib/usage-scope";

/**
 * Puts the content of the chronicle the template was taken from among the
 * materials, or takes it out again – the user decides how an older chronicle
 * is used (a chronicle of the very year gives facts too). Reading it in costs
 * one helper model call; materials already there are not read again.
 */

export interface ChronicleContentDeps {
  uploadRepository: Pick<UploadRepository, "findById" | "update">;
  knowledgeItemRepository: Pick<
    KnowledgeItemRepository,
    "findByMunicipality" | "createMany" | "delete"
  >;
  documentProcessorService: Pick<DocumentProcessorService, "processDocument">;
}

export type ChronicleContentResult =
  | { ok: true; materials: number; removed: number }
  | { ok: false; error: string };

export async function chronicleContentAsMaterials(
  deps: ChronicleContentDeps,
  input: {
    municipalityId: string;
    userId: string;
    uploadId: string;
    /** true: among the materials; false: out of them. */
    use: boolean;
    /** The chronicle year the content is read for. */
    year: number;
  },
): Promise<ChronicleContentResult> {
  const upload = await deps.uploadRepository.findById(input.uploadId);
  if (!upload || upload.municipalityId !== input.municipalityId) {
    return { ok: false, error: "Soubor nenalezen." };
  }
  if (upload.documentType !== OLDER_CHRONICLE_DOCUMENT_TYPE) {
    return {
      ok: false,
      error:
        "Tento soubor není kronika, ze které je vzor – jeho obsah už mezi podklady je.",
    };
  }

  const items = (
    await deps.knowledgeItemRepository.findByMunicipality(
      input.municipalityId,
      { sourceType: "upload" },
    )
  ).filter((item) => item.sourceId === upload.id);

  if (!input.use) {
    for (const item of items) {
      await deps.knowledgeItemRepository.delete(item.id);
    }
    await deps.uploadRepository.update(upload.id, { itemsCreated: 0 });
    return { ok: true, materials: 0, removed: items.length };
  }

  const ofYear = items.filter((item) => item.metadata?.year === input.year);
  if (ofYear.length > 0) {
    return { ok: true, materials: ofYear.length, removed: 0 };
  }
  const text = upload.extractedText?.trim();
  if (!text) return { ok: false, error: "V souboru není čitelný text." };

  // Read without a year (attached before the chronicle had one): read again
  // for the year. What was read for another year stays that year's.
  for (const item of items.filter((i) => i.metadata?.year === undefined)) {
    await deps.knowledgeItemRepository.delete(item.id);
  }

  const result = await withUsageScope({ purpose: "document" }, () =>
    deps.documentProcessorService.processDocument(
      HELPER_MODEL_ID,
      text,
      upload.fileName,
      input.municipalityId,
      upload.id,
      input.userId,
      { year: input.year },
    ),
  );
  const created = await deps.knowledgeItemRepository.createMany(result.items);
  await deps.uploadRepository.update(upload.id, {
    itemsCreated: created.length,
  });
  return { ok: true, materials: created.length, removed: 0 };
}
