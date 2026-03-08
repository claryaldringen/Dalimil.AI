import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { getCrawlStatus } from "@/application/use-cases/get-crawl-status";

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
  const job = await getCrawlStatus(
    { crawlJobRepository: container.crawlJobRepository },
    session.user.municipalityId,
  );

  return NextResponse.json({ crawlJob: job });
}
