import { NextResponse } from "next/server";
import { sessionChronicle } from "@/app/api/_lib/session";
import { getContainer } from "@/container";

/**
 * How far the municipality's website reading is, for a chat that went on
 * before it finished (it then tells Dalimil with the website-read trigger).
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const access = await sessionChronicle(id);
  if (!access.ok) return access.response;
  const job = await getContainer().crawlJobRepository.findLatestByMunicipality(
    access.entry.municipalityId,
  );
  return NextResponse.json({
    status: job?.status ?? "none",
    pages: job?.pagesCrawled ?? 0,
  });
}
