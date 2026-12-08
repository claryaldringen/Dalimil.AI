import { firstMunicipalityId } from "@/application/access/first-municipality";
import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { getCrawlStatus } from "@/application/use-cases/get-crawl-status";

export async function GET() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const municipalityId = await firstMunicipalityId(
    getContainer(),
    session.user.id,
  );
  if (!municipalityId) {
    return NextResponse.json({ error: "Obec nenalezena" }, { status: 404 });
  }

  const container = getContainer();
  const job = await getCrawlStatus(
    { crawlJobRepository: container.crawlJobRepository },
    municipalityId,
  );

  return NextResponse.json({ crawlJob: job });
}
