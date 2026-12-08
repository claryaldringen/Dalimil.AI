import { NextResponse } from "next/server";
import { z } from "zod";
import { sessionMember } from "@/app/api/_lib/session";
import { getContainer } from "@/container";

type Params = { params: Promise<{ id: string; itemId: string }> };

const patchSchema = z
  .object({
    title: z.string().trim().min(1, "Název nesmí být prázdný.").max(200),
    content: z.string().max(10000),
    date: z.iso.date("Datum zadejte jako den, měsíc a rok.").nullable(),
  })
  .partial()
  .strict();

/** The item, when it belongs to the municipality the user is a member of. */
async function ownItem(id: string, itemId: string) {
  const access = await sessionMember(id);
  if (!access.ok) return access;
  const item = await getContainer().knowledgeItemRepository.findById(itemId);
  if (!item || item.municipalityId !== id) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "Podklad nenalezen" },
        { status: 404 },
      ),
    };
  }
  return { ok: true as const, item };
}

/** Edits a material in place: its title, text and date. */
export async function PATCH(request: Request, { params }: Params) {
  const { id, itemId } = await params;
  const own = await ownItem(id, itemId);
  if (!own.ok) return own.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Neplatné údaje." },
      { status: 400 },
    );
  }
  const { date, ...rest } = parsed.data;
  const item = await getContainer().knowledgeItemRepository.update(itemId, {
    ...rest,
    ...(date !== undefined && {
      date: date ? new Date(`${date}T00:00:00.000Z`) : null,
    }),
  });
  return NextResponse.json({ item });
}

export async function DELETE(_request: Request, { params }: Params) {
  const { id, itemId } = await params;
  const own = await ownItem(id, itemId);
  if (!own.ok) return own.response;
  await getContainer().knowledgeItemRepository.delete(itemId);
  return NextResponse.json({ ok: true });
}
