import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import type { KnowledgeItemType } from "@/domain/entities";

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const year = searchParams.get("year");
  const type = searchParams.get("type");
  const category = searchParams.get("category");

  const container = getContainer();
  const items = await container.knowledgeItemRepository.findByMunicipality(
    session.user.municipalityId,
    {
      type: (type as KnowledgeItemType) ?? undefined,
      category: category ?? undefined,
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
