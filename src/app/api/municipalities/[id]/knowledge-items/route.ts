import { NextResponse } from "next/server";
import { z } from "zod";
import { sessionMember } from "@/app/api/_lib/session";
import { getContainer } from "@/container";
import type { KnowledgeItem, KnowledgeSourceType } from "@/domain/entities";
import { KNOWLEDGE_SOURCE_TYPES } from "@/domain/value-objects/knowledge-item-type";
import { yearRange } from "@/application/use-cases/public-data-status";

type Params = { params: Promise<{ id: string }> };

/** At most this many items go to the page; the rest wait for a narrower search. */
const LIMIT = 200;

const lower = (s: string) => s.toLocaleLowerCase("cs");

/** Newest date first, undated last; then the newest added. */
function byDate(a: KnowledgeItem, b: KnowledgeItem): number {
  const ad = a.date?.getTime() ?? -Infinity;
  const bd = b.date?.getTime() ?? -Infinity;
  if (ad !== bd) return bd - ad;
  return b.createdAt.getTime() - a.createdAt.getTime();
}

/**
 * The municipality's materials of the given source types, optionally of one
 * year (undated ones included) and containing a text.
 */
export async function GET(request: Request, { params }: Params) {
  const { id } = await params;
  const access = await sessionMember(id);
  if (!access.ok) return access.response;

  const search = new URL(request.url).searchParams;
  const types = (search.get("sourceTypes") ?? "")
    .split(",")
    .filter((t): t is KnowledgeSourceType =>
      (KNOWLEDGE_SOURCE_TYPES as readonly string[]).includes(t),
    );
  const year = Number(search.get("year")) || null;
  const q = lower(search.get("q")?.trim() ?? "");

  const repo = getContainer().knowledgeItemRepository;
  const lists = await Promise.all(
    (types.length ? types : KNOWLEDGE_SOURCE_TYPES).map((sourceType) =>
      repo.findByMunicipality(id, {
        sourceType,
        ...(year && { dateRange: yearRange(year), includeUndated: true }),
      }),
    ),
  );
  const items = lists
    .flat()
    .filter(
      (i) =>
        !q || lower(i.title).includes(q) || lower(i.content ?? "").includes(q),
    )
    .sort(byDate);

  return NextResponse.json({
    items: items.slice(0, LIMIT),
    total: items.length,
  });
}

const deleteSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(500),
});

/** Deletes the given materials (e.g. everything read from one link). */
export async function DELETE(request: Request, { params }: Params) {
  const { id } = await params;
  const access = await sessionMember(id);
  if (!access.ok) return access.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  const parsed = deleteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Chybí, co smazat." }, { status: 400 });
  }
  await getContainer().knowledgeItemRepository.deleteMany(id, parsed.data.ids);
  return NextResponse.json({ ok: true });
}
