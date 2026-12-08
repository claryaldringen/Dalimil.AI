import { firstMunicipalityId } from "@/application/access/first-municipality";
import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { KNOWLEDGE_ITEM_TYPES } from "@/domain/value-objects/knowledge-item-type";

const updateKnowledgeItemSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  content: z.string().max(10000).optional(),
  type: z.enum(KNOWLEDGE_ITEM_TYPES).optional(),
  category: z.string().max(50).optional(),
  date: z.string().date().nullable().optional(),
  dateEnd: z.string().date().nullable().optional(),
  verified: z.boolean().optional(),
});

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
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

  const { id } = await params;
  const container = getContainer();
  const item = await container.knowledgeItemRepository.findById(id);

  if (!item || item.municipalityId !== municipalityId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return NextResponse.json({ item });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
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

  const { id } = await params;
  const container = getContainer();
  const existing = await container.knowledgeItemRepository.findById(id);

  if (!existing || existing.municipalityId !== municipalityId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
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
  const result = updateKnowledgeItemSchema.safeParse(body);

  if (!result.success) {
    return NextResponse.json(
      { error: "Validation failed", details: result.error.flatten() },
      { status: 400 },
    );
  }

  const { date, dateEnd, ...rest } = result.data;

  const data: Record<string, unknown> = { ...rest };
  if (date !== undefined) {
    data.date = date ? new Date(date) : null;
  }
  if (dateEnd !== undefined) {
    data.dateEnd = dateEnd ? new Date(dateEnd) : null;
  }

  const item = await container.knowledgeItemRepository.update(id, data);

  return NextResponse.json({ item });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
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

  const { id } = await params;
  const container = getContainer();
  const existing = await container.knowledgeItemRepository.findById(id);

  if (!existing || existing.municipalityId !== municipalityId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  await container.knowledgeItemRepository.delete(id);

  return NextResponse.json({ success: true });
}
