import { NextResponse } from "next/server";
import { sessionChronicle } from "@/app/api/_lib/session";
import { getContainer } from "@/container";
import { updateEntrySchema } from "@/application/validators/chronicle-entry";
import { contentVersion } from "@/lib/content-version";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const access = await sessionChronicle(id);
  if (!access.ok) return access.response;
  return NextResponse.json({ entry: access.entry });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const access = await sessionChronicle(id);
  if (!access.ok) return access.response;
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Neplatný formát požadavku" },
      { status: 400 },
    );
  }
  const parsed = updateEntrySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }

  const container = getContainer();
  const existing = access.entry;

  const { baseVersion, ...changes } = parsed.data;
  // Never save over text that was changed elsewhere (another tab, Claude Code).
  // The same text again is no conflict (an overlapping save stored it).
  if (
    changes.content !== undefined &&
    changes.content !== existing.content &&
    baseVersion !== undefined &&
    baseVersion !== contentVersion(existing.content)
  ) {
    return NextResponse.json(
      { error: "Kronika se mezitím změnila.", entry: existing },
      { status: 409 },
    );
  }

  const entry = await container.chronicleEntryRepository.update(id, changes);
  return NextResponse.json({ entry });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const access = await sessionChronicle(id);
  if (!access.ok) return access.response;

  await getContainer().chronicleEntryRepository.delete(id);
  return NextResponse.json({ success: true });
}
