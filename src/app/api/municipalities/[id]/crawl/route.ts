import { NextResponse } from "next/server";
import { afterResponse } from "@/app/api/_lib/keep-alive";
import { sessionMember } from "@/app/api/_lib/session";
import { getContainer } from "@/container";
import {
  parseMemory,
  wasRead,
} from "@/application/use-cases/website-documents-memory";
import { getCrawlStatus } from "@/application/use-cases/get-crawl-status";
import { startWebsiteCrawl } from "@/application/use-cases/start-municipality-background-work";
import { withUsageScope } from "@/lib/usage-scope";

type Params = { params: Promise<{ id: string }> };

/** How the reading of the municipality's website went last time. */
export async function GET(_request: Request, { params }: Params) {
  const { id } = await params;
  const access = await sessionMember(id);
  if (!access.ok) return access.response;
  const container = getContainer();
  const [job, municipality, documents] = await Promise.all([
    getCrawlStatus(container, id),
    container.municipalityRepository.findById(id),
    container.municipalitySourceRepository.findByMunicipalityAndAdapter(
      id,
      "website_documents",
    ),
  ]);
  return NextResponse.json({
    websiteUrl: municipality?.websiteUrl ?? null,
    // Distinct documents that were read: the memory has one entry per URL
    // and year, also for a document that failed or cannot be read.
    documents: new Set(
      parseMemory(documents?.config, 0)
        .read.filter(wasRead)
        .map((d) => d.url),
    ).size,
    job: job && {
      status: job.status,
      pagesCrawled: job.pagesCrawled,
      startedAt: job.startedAt,
      completedAt: job.completedAt,
      errorMessage: job.errorMessage,
    },
  });
}

/** Reads the municipality's website again (in the background). */
export async function POST(_request: Request, { params }: Params) {
  const { id } = await params;
  const access = await sessionMember(id);
  if (!access.ok) return access.response;
  const container = getContainer();
  const municipality = await container.municipalityRepository.findById(id);
  if (!municipality?.websiteUrl) {
    return NextResponse.json(
      { error: "Obec nemá uložený web. Doplňte ho v údajích o obci." },
      { status: 400 },
    );
  }
  await startWebsiteCrawl(container, id, access.userId, (task) =>
    afterResponse(() =>
      // The user's reading of the website, for no chronicle.
      withUsageScope(
        {
          userId: access.userId,
          municipalityId: id,
          chronicleEntryId: null,
          purpose: "website",
        },
        task,
      ),
    ),
  );
  return NextResponse.json({ started: true });
}
