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
  combineTemplates,
  describeTemplate,
  saveMunicipalityTemplate,
  summarizeStyle,
  type TemplateDescription,
  type TemplateTake,
} from "./template";
import { withUsageScope } from "@/lib/usage-scope";

/**
 * Turns an older chronicle – a file attached in the chat or a link – into the
 * municipality's template, as the settings page upload does: its chapters and
 * style, or only one of them, as the user chose. The materials already
 * extracted from that file are removed unless the user wants its content
 * among the materials too.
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
      /** Materials from the file that stay (keepMaterials). */
      materials: number;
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
    /** What to take from the chronicle; both by default. */
    take?: TemplateTake;
    /** Keep what the file gave as materials (the user wants its content). */
    keepMaterials?: boolean;
  },
): Promise<TemplateFromSourceResult> {
  const take = input.take ?? "chapters-and-style";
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

  const styleText = await withUsageScope({ purpose: "template" }, () =>
    deps.styleProfileService.extractStyleProfile(
      HELPER_MODEL_ID,
      document.text,
      undefined,
      document.html,
      document.pdfBuffer,
    ),
  );
  // Saved, it would look like no template at all: Dalimil would ask for the
  // older chronicle again and then be refused with "the template exists".
  if (take !== "style" && describeTemplate(styleText).isDefault) {
    return { ok: false, error: NO_CHAPTERS };
  }
  const combined = combineTemplates(
    municipality?.chronicleStyleText,
    styleText,
    take,
    municipality?.name,
  );
  const saved = await saveMunicipalityTemplate(
    deps,
    input.municipalityId,
    combined,
    input.replaceExisting,
  );
  if (!saved.ok) return { ok: false, error: TEMPLATE_EXISTS };

  let removedMaterials = 0;
  let materials = 0;
  if ("uploadId" in input.source) {
    const uploadId = input.source.uploadId;
    const items = (
      await deps.knowledgeItemRepository.findByMunicipality(
        input.municipalityId,
        { sourceType: "upload" },
      )
    ).filter((i) => i.sourceId === uploadId);
    if (input.keepMaterials) {
      materials = items.length;
    } else {
      for (const item of items) {
        await deps.knowledgeItemRepository.delete(item.id);
        removedMaterials++;
      }
    }
    // The file says it is the template's chronicle and what it still gives.
    await deps.uploadRepository.update(uploadId, {
      documentType: OLDER_CHRONICLE_DOCUMENT_TYPE,
      itemsCreated: materials,
    });
  }

  return {
    ok: true,
    template: saved.template,
    style: summarizeStyle(combined),
    removedMaterials,
    materials,
  };
}
