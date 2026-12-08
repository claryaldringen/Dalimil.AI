import { NextResponse } from "next/server";
import { z } from "zod";
import { sessionMember } from "@/app/api/_lib/session";
import { getContainer } from "@/container";
import {
  PUBLIC_SOURCES,
  fetchPublicSources,
} from "@/application/use-cases/chronicle-sources";
import { publicDataStatus } from "@/application/use-cases/public-data-status";

type Params = { params: Promise<{ id: string }> };

const yearSchema = z.coerce
  .number()
  .int()
  .min(2000)
  .max(new Date().getFullYear());

/** Per public source: the year's item count and when it was downloaded. */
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
  return NextResponse.json({
    year: year.data,
    sources: await publicDataStatus(getContainer(), id, year.data),
  });
}

const refetchSchema = z.object({
  source: z.enum(PUBLIC_SOURCES),
  year: yearSchema,
});

/** Downloads one source for one year again. */
export async function POST(request: Request, { params }: Params) {
  const { id } = await params;
  const access = await sessionMember(id);
  if (!access.ok) return access.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  const parsed = refetchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Neplatný zdroj nebo rok." },
      { status: 400 },
    );
  }
  const [result] = await fetchPublicSources(getContainer(), {
    municipalityId: id,
    year: parsed.data.year,
    userId: access.userId,
    sources: [parsed.data.source],
  });
  return NextResponse.json({ result });
}
