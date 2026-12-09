import type {
  KnowledgeItemRepository,
  MunicipalityRepository,
  UploadRepository,
} from "@/domain/repositories";
import type { CrawlerService } from "@/domain/services/crawler-service";
import type { DocumentExtractorService } from "@/domain/services/document-extractor-service";
import type { FileStorageService } from "@/domain/services/file-storage-service";
import type { StyleProfileService } from "@/domain/services/style-profile-service";
import { OLDER_CHRONICLE_DOCUMENT_TYPE } from "@/domain/entities";
import { HELPER_MODEL_ID } from "@/lib/constants";
import {
  describeTemplate,
  saveMunicipalityTemplate,
  summarizeStyle,
  type TemplateDescription,
} from "./template";

/**
 * Turns an older chronicle – a file attached in the chat or a link – into the
 * municipality's template (chapters + style), as the settings page upload
 * does. The materials already extracted from that file are removed: an older
 * chronicle is never a material for this year.
 */

export type TemplateSource = { uploadId: string } | { url: string };

export interface TemplateFromSourceDeps {
  uploadRepository: Pick<UploadRepository, "findById" | "update">;
  knowledgeItemRepository: Pick<
    KnowledgeItemRepository,
    "findByMunicipality" | "delete"
  >;
  municipalityRepository: Pick<MunicipalityRepository, "findById" | "update">;
  fileStorageService: Pick<FileStorageService, "read">;
  documentExtractorService: Pick<
    DocumentExtractorService,
    "extractText" | "extractHtml" | "supportsMimeType"
  >;
  styleProfileService: Pick<StyleProfileService, "extractStyleProfile">;
  crawlerService: Pick<CrawlerService, "fetchFile">;
}

export type TemplateFromSourceResult =
  | {
      ok: true;
      template: TemplateDescription;
      style: string;
      removedMaterials: number;
    }
  | { ok: false; error: string };

const TEMPLATE_EXISTS =
  "Obec už vzor má. Zeptejte se uživatele, jestli ho nahradit.";
const NO_CHAPTERS =
  "V kronice nejsou rozpoznatelné kapitoly (aspoň čtyři nadpisy), takže z ní vzor nejde vzít. Nic se neuložilo.";

interface SourceDocument {
  text: string;
  html: string | null;
  pdfBuffer: Buffer | null;
}

async function readUpload(
  deps: TemplateFromSourceDeps,
  municipalityId: string,
  uploadId: string,
): Promise<SourceDocument | string> {
  const upload = await deps.uploadRepository.findById(uploadId);
  if (!upload || upload.municipalityId !== municipalityId) {
    return "Soubor nenalezen.";
  }
  if (upload.status === "processing") {
    return "Soubor se ještě zpracovává. Počkejte, až bude hotový.";
  }
  const buffer = await deps.fileStorageService.read(upload.storagePath);
  const text =
    upload.extractedText?.trim() ||
    (deps.documentExtractorService.supportsMimeType(upload.mimeType)
      ? (
          await deps.documentExtractorService.extractText(
            buffer,
            upload.mimeType,
          )
        ).text
      : "");
  return {
    text,
    html: await deps.documentExtractorService.extractHtml(
      buffer,
      upload.mimeType,
    ),
    pdfBuffer: upload.mimeType === "application/pdf" ? buffer : null,
  };
}

async function readLink(
  deps: TemplateFromSourceDeps,
  url: string,
): Promise<SourceDocument | string> {
  const file = await deps.crawlerService.fetchFile(url);
  if (!file) return "Odkaz se nepodařilo stáhnout.";
  if (!deps.documentExtractorService.supportsMimeType(file.mimeType)) {
    return "Na odkazu není dokument, ze kterého by šlo číst.";
  }
  const { text } = await deps.documentExtractorService.extractText(
    file.buffer,
    file.mimeType,
  );
  return {
    text,
    html: await deps.documentExtractorService.extractHtml(
      file.buffer,
      file.mimeType,
    ),
    pdfBuffer: file.mimeType === "application/pdf" ? file.buffer : null,
  };
}

export async function createTemplateFromSource(
  deps: TemplateFromSourceDeps,
  input: {
    municipalityId: string;
    source: TemplateSource;
    replaceExisting: boolean;
  },
): Promise<TemplateFromSourceResult> {
  // Refuse before reading the file, so no model call is spent.
  const municipality = await deps.municipalityRepository.findById(
    input.municipalityId,
  );
  if (municipality?.chronicleStyleText?.trim() && !input.replaceExisting) {
    return { ok: false, error: TEMPLATE_EXISTS };
  }

  const document =
    "uploadId" in input.source
      ? await readUpload(deps, input.municipalityId, input.source.uploadId)
      : await readLink(deps, input.source.url);
  if (typeof document === "string") return { ok: false, error: document };
  if (!document.text.trim()) {
    return { ok: false, error: "V souboru není čitelný text." };
  }

  const styleText = await deps.styleProfileService.extractStyleProfile(
    HELPER_MODEL_ID,
    document.text,
    undefined,
    document.html,
    document.pdfBuffer,
  );
  // Saved, it would look like no template at all: Dalimil would ask for the
  // older chronicle again and then be refused with "the template exists".
  if (describeTemplate(styleText).isDefault) {
    return { ok: false, error: NO_CHAPTERS };
  }
  const saved = await saveMunicipalityTemplate(
    deps,
    input.municipalityId,
    styleText,
    input.replaceExisting,
  );
  if (!saved.ok) return { ok: false, error: TEMPLATE_EXISTS };

  let removedMaterials = 0;
  if ("uploadId" in input.source) {
    const uploadId = input.source.uploadId;
    const items = await deps.knowledgeItemRepository.findByMunicipality(
      input.municipalityId,
      { sourceType: "upload" },
    );
    for (const item of items.filter((i) => i.sourceId === uploadId)) {
      await deps.knowledgeItemRepository.delete(item.id);
      removedMaterials++;
    }
    // Otherwise the file would still say it gave materials.
    await deps.uploadRepository.update(uploadId, {
      documentType: OLDER_CHRONICLE_DOCUMENT_TYPE,
      itemsCreated: 0,
    });
  }

  return {
    ok: true,
    template: saved.template,
    style: summarizeStyle(styleText),
    removedMaterials,
  };
}
