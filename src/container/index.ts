import { db } from "@/infrastructure/database/client";
import { UserRepositoryImpl } from "@/infrastructure/database/repositories/user-repository-impl";
import { MunicipalityRepositoryImpl } from "@/infrastructure/database/repositories/municipality-repository-impl";
import { ChronicleEntryRepositoryImpl } from "@/infrastructure/database/repositories/chronicle-entry-repository-impl";
import { SourceEventRepositoryImpl } from "@/infrastructure/database/repositories/source-event-repository-impl";
import { AiGenerationRepositoryImpl } from "@/infrastructure/database/repositories/ai-generation-repository-impl";
import { ChroniclePurchaseRepositoryImpl } from "@/infrastructure/database/repositories/chronicle-purchase-repository-impl";
import { UctarnaGateway } from "@/infrastructure/payments/uctarna-gateway";
import { warnAboutPaymentSetup } from "./payment-warnings";
import { env } from "@/lib/env";
import { AiUsageRepositoryImpl } from "@/infrastructure/database/repositories/ai-usage-repository-impl";
import { CrawlJobRepositoryImpl } from "@/infrastructure/database/repositories/crawl-job-repository-impl";
import { CrawledPageRepositoryImpl } from "@/infrastructure/database/repositories/crawled-page-repository-impl";
import { KnowledgeItemRepositoryImpl } from "@/infrastructure/database/repositories/knowledge-item-repository-impl";
import { MunicipalitySourceRepositoryImpl } from "@/infrastructure/database/repositories/municipality-source-repository-impl";
import { ChronicleMessageRepositoryImpl } from "@/infrastructure/database/repositories/chronicle-message-repository-impl";
import { SetupMessageRepositoryImpl } from "@/infrastructure/database/repositories/setup-message-repository-impl";
import { MunicipalityMemberRepositoryImpl } from "@/infrastructure/database/repositories/municipality-member-repository-impl";
import { ChronicleDraftRepositoryImpl } from "@/infrastructure/database/repositories/chronicle-draft-repository-impl";
import { AiServiceImpl } from "@/infrastructure/ai/ai-service-impl";
import { AresServiceImpl } from "@/infrastructure/ares/ares-service-impl";
import { NominatimGeocodingService } from "@/infrastructure/geocoding/nominatim-geocoding-service";
import { WebsiteDiscoveryServiceImpl } from "@/infrastructure/scraping/website-discovery-service-impl";
import { CrawlerServiceImpl } from "@/infrastructure/scraping/crawler-service-impl";
import { ContentExtractorServiceImpl } from "@/infrastructure/scraping/content-extractor-service-impl";
import { CategorizerServiceImpl } from "@/infrastructure/ai/categorizer-service-impl";
import { UploadRepositoryImpl } from "@/infrastructure/database/repositories/upload-repository-impl";
import { InviteRepositoryImpl } from "@/infrastructure/database/repositories/invite-repository-impl";
import { ApiTokenRepositoryImpl } from "@/infrastructure/database/repositories/api-token-repository-impl";
import { ExternalLinkRepositoryImpl } from "@/infrastructure/database/repositories/external-link-repository-impl";
import { LocalFileStorageService } from "@/infrastructure/storage/local-file-storage-service";
import { DocumentExtractorServiceImpl } from "@/infrastructure/document/document-extractor-service-impl";
import { DocumentProcessorServiceImpl } from "@/infrastructure/ai/document-processor-service-impl";
import { StyleProfileServiceImpl } from "@/infrastructure/ai/style-profile-service-impl";
import { CouncilExtractorServiceImpl } from "@/infrastructure/ai/council-extractor-service-impl";
import { ContextDiscoveryServiceImpl } from "@/infrastructure/ai/context-discovery-service-impl";
import { usageRecorded } from "@/infrastructure/ai/usage-middleware";
import { ChmuApiServiceImpl } from "@/infrastructure/chmu/chmu-api-service";
import { StatniPokladnaService } from "@/infrastructure/budget/statni-pokladna-service";
import { CsuPopulationService } from "@/infrastructure/population/csu-population-service";
import { MunipolisRssService } from "@/infrastructure/munipolis/munipolis-rss-service";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { ChronicleEntryRepository } from "@/domain/repositories/chronicle-entry-repository";
import type { SourceEventRepository } from "@/domain/repositories/source-event-repository";
import type { AiGenerationRepository } from "@/domain/repositories/ai-generation-repository";
import type { ChroniclePurchaseRepository } from "@/domain/repositories/chronicle-purchase-repository";
import type { PaymentGateway } from "@/domain/services/payment-gateway";
import type { AiUsageRepository } from "@/domain/repositories/ai-usage-repository";
import type { CrawlJobRepository } from "@/domain/repositories/crawl-job-repository";
import type { CrawledPageRepository } from "@/domain/repositories/crawled-page-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { UploadRepository } from "@/domain/repositories/upload-repository";
import type { InviteRepository } from "@/domain/repositories/invite-repository";
import type { ApiTokenRepository } from "@/domain/repositories/api-token-repository";
import type { ExternalLinkRepository } from "@/domain/repositories/external-link-repository";
import type { ChronicleMessageRepository } from "@/domain/repositories/chronicle-message-repository";
import type { SetupMessageRepository } from "@/domain/repositories/setup-message-repository";
import type { MunicipalityMemberRepository } from "@/domain/repositories/municipality-member-repository";
import type { ChronicleDraftRepository } from "@/domain/repositories/chronicle-draft-repository";
import type {
  AiService,
  AresService,
  ReverseGeocodingService,
  WebsiteDiscoveryService,
  CrawlerService,
  ContentExtractorService,
  CategorizerService,
  FileStorageService,
  DocumentExtractorService,
  DocumentProcessorService,
  StyleProfileService,
  CouncilExtractorService,
  ContextDiscoveryService,
  ChmuService,
  BudgetService,
  PopulationService,
  MunipolisService,
} from "@/domain/services";

export interface Container {
  userRepository: UserRepository;
  municipalityRepository: MunicipalityRepository;
  chronicleEntryRepository: ChronicleEntryRepository;
  sourceEventRepository: SourceEventRepository;
  aiGenerationRepository: AiGenerationRepository;
  aiUsageRepository: AiUsageRepository;
  chroniclePurchaseRepository: ChroniclePurchaseRepository;
  paymentGateway: PaymentGateway;
  /**
   * Settles once every usage row of the model calls made so far is written
   * (or failed); never rejects. Recording does not hold up a call, so work
   * kept alive after a response, and a script before it exits, waits for it.
   */
  usageRecorded: () => Promise<void>;
  crawlJobRepository: CrawlJobRepository;
  crawledPageRepository: CrawledPageRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  municipalitySourceRepository: MunicipalitySourceRepository;
  uploadRepository: UploadRepository;
  inviteRepository: InviteRepository;
  apiTokenRepository: ApiTokenRepository;
  externalLinkRepository: ExternalLinkRepository;
  chronicleMessageRepository: ChronicleMessageRepository;
  setupMessageRepository: SetupMessageRepository;
  municipalityMemberRepository: MunicipalityMemberRepository;
  chronicleDraftRepository: ChronicleDraftRepository;
  aiService: AiService;
  aresService: AresService;
  reverseGeocodingService: ReverseGeocodingService;
  websiteDiscoveryService: WebsiteDiscoveryService;
  crawlerService: CrawlerService;
  contentExtractorService: ContentExtractorService;
  categorizerService: CategorizerService;
  fileStorageService: FileStorageService;
  documentExtractorService: DocumentExtractorService;
  documentProcessorService: DocumentProcessorService;
  styleProfileService: StyleProfileService;
  councilExtractorService: CouncilExtractorService;
  contextDiscoveryService: ContextDiscoveryService;
  chmuService: ChmuService;
  budgetService: BudgetService;
  populationService: PopulationService;
  munipolisService: MunipolisService;
}

let container: Container | null = null;

export function getContainer(): Container {
  if (!container) {
    const paymentGateway = new UctarnaGateway(
      {
        url: env.UCTARNA_URL,
        apiKey: env.UCTARNA_API_KEY,
        webhookSecret: env.UCTARNA_WEBHOOK_SECRET,
      },
      fetch,
    );
    warnAboutPaymentSetup(paymentGateway);
    container = {
      userRepository: new UserRepositoryImpl(db),
      municipalityRepository: new MunicipalityRepositoryImpl(db),
      chronicleEntryRepository: new ChronicleEntryRepositoryImpl(db),
      sourceEventRepository: new SourceEventRepositoryImpl(db),
      aiGenerationRepository: new AiGenerationRepositoryImpl(db),
      aiUsageRepository: new AiUsageRepositoryImpl(db),
      chroniclePurchaseRepository: new ChroniclePurchaseRepositoryImpl(db),
      paymentGateway,
      usageRecorded,
      crawlJobRepository: new CrawlJobRepositoryImpl(db),
      crawledPageRepository: new CrawledPageRepositoryImpl(db),
      knowledgeItemRepository: new KnowledgeItemRepositoryImpl(db),
      municipalitySourceRepository: new MunicipalitySourceRepositoryImpl(db),
      uploadRepository: new UploadRepositoryImpl(db),
      inviteRepository: new InviteRepositoryImpl(db),
      apiTokenRepository: new ApiTokenRepositoryImpl(db),
      externalLinkRepository: new ExternalLinkRepositoryImpl(db),
      chronicleMessageRepository: new ChronicleMessageRepositoryImpl(db),
      setupMessageRepository: new SetupMessageRepositoryImpl(db),
      municipalityMemberRepository: new MunicipalityMemberRepositoryImpl(db),
      chronicleDraftRepository: new ChronicleDraftRepositoryImpl(db),
      aiService: new AiServiceImpl(),
      aresService: new AresServiceImpl(),
      reverseGeocodingService: new NominatimGeocodingService(),
      websiteDiscoveryService: new WebsiteDiscoveryServiceImpl(),
      crawlerService: new CrawlerServiceImpl(),
      contentExtractorService: new ContentExtractorServiceImpl(),
      categorizerService: new CategorizerServiceImpl(),
      fileStorageService: new LocalFileStorageService(env.UPLOAD_DIR),
      documentExtractorService: new DocumentExtractorServiceImpl(),
      documentProcessorService: new DocumentProcessorServiceImpl(
        new MunicipalityRepositoryImpl(db),
      ),
      styleProfileService: new StyleProfileServiceImpl(),
      councilExtractorService: new CouncilExtractorServiceImpl(),
      contextDiscoveryService: new ContextDiscoveryServiceImpl(),
      chmuService: new ChmuApiServiceImpl(),
      budgetService: new StatniPokladnaService(),
      populationService: new CsuPopulationService(),
      munipolisService: new MunipolisRssService(),
    };
  }
  return container;
}
