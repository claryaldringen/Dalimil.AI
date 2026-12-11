import { NextResponse } from "next/server";
import { z } from "zod";
import { sessionMember } from "@/app/api/_lib/session";
import { getContainer } from "@/container";
import { publicSourcesFor } from "@/application/public-data/load-public-data";

type Params = { params: Promise<{ id: string }> };

const yearSchema = z.coerce
  .number()
  .int()
  .min(2000)
  .max(new Date().getFullYear());

/** Which public sources are read for the year and why one is not. */
export async function GET(request: Request, { params }: Params) {
  const { id } = await params;
  const access = await sessionMember(id);
  if (!access.ok) return access.response;
  const year = yearSchema.safeParse(
    new URL(request.url).searchParams.get("year"),
  );
  if (!year.success) {
    return NextResponse.json({ error: "Neplatný rok." }, { status: 400 });
  }
  const municipality = await getContainer().municipalityRepository.findById(id);
  if (!municipality) {
    return NextResponse.json({ error: "Obec nenalezena." }, { status: 404 });
  }
  return NextResponse.json({
    sources: publicSourcesFor(municipality, year.data),
  });
}
