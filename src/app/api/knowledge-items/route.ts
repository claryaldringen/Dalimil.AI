import { firstMunicipalityId } from "@/application/access/first-municipality";
import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { createKnowledgeItemSchema } from "@/application/validators/knowledge-item";
import type { KnowledgeItemType } from "@/domain/entities";

export async function GET(request: Request) {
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

  const { searchParams } = new URL(request.url);
  const year = searchParams.get("year");
  const type = searchParams.get("type");
  const sourceType = searchParams.get("sourceType");
  const category = searchParams.get("category");
  const includeUndated = searchParams.get("includeUndated") === "true";

  const container = getContainer();
  const items = await container.knowledgeItemRepository.findByMunicipality(
    municipalityId,
    {
      type: (type as KnowledgeItemType) ?? undefined,
      sourceType: sourceType ?? undefined,
      category: category ?? undefined,
      includeUndated,
      dateRange: year
        ? {
            from: new Date(`${year}-01-01`),
            to: new Date(`${year}-12-31`),
          }
        : undefined,
    },
  );

  return NextResponse.json({ items });
}

export async function POST(request: Request) {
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

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Neplatný formát požadavku" },
      { status: 400 },
    );
  }
  const result = createKnowledgeItemSchema.safeParse(body);

  if (!result.success) {
    return NextResponse.json(
      { error: "Validation failed", details: result.error.flatten() },
      { status: 400 },
    );
  }

  const { title, content, type, category, date, dateEnd } = result.data;

  const container = getContainer();
  const item = await container.knowledgeItemRepository.create({
    municipalityId: municipalityId,
    title,
    content: content ?? null,
    type,
    category: category ?? null,
    sourceType: "manual",
    sourceId: null,
    sourceUrl: null,
    contentHash: null,
    date: date ? new Date(date) : null,
    dateEnd: dateEnd ? new Date(dateEnd) : null,
    confidence: 1.0,
    verified: true,
    relevance: 0.5,
    tags: [],
    metadata: {},
    createdBy: session.user.id,
  });

  return NextResponse.json({ item }, { status: 201 });
}
