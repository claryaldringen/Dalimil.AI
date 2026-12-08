import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { createChronicleSchema } from "@/application/validators/chronicle-entry";
import { createChronicle } from "@/application/use-cases/create-chronicle";
import { listChronicles } from "@/application/use-cases/list-chronicles";
import { sessionMember, sessionUser } from "@/app/api/_lib/session";
import { firstMunicipalityId } from "@/application/access/first-municipality";

export async function GET() {
  const user = await sessionUser();
  if (!user.ok) return user.response;
  const entries = await listChronicles(getContainer(), user.userId);
  return NextResponse.json({ entries });
}

const municipalitySchema = z.object({
  municipalityId: z.string().min(1).max(100).optional(),
});

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Neplatný formát požadavku" },
      { status: 400 },
    );
  }
  const parsed = createChronicleSchema.safeParse(body);
  const target = municipalitySchema.safeParse(body);
  if (!parsed.success || !target.success) {
    return NextResponse.json(
      {
        error: parsed.success
          ? "Neplatná obec"
          : parsed.error.issues[0].message,
      },
      { status: 400 },
    );
  }

  // Transitional: callers that do not send the municipality yet use the
  // user's first one (removed with the old pages).
  const municipalityId =
    target.data.municipalityId ??
    (await firstMunicipalityId(getContainer(), session.user.id));
  if (!municipalityId) {
    return NextResponse.json({ error: "Chybí obec" }, { status: 400 });
  }
  const member = await sessionMember(municipalityId);
  if (!member.ok) return member.response;

  const entry = await createChronicle(getContainer(), {
    municipalityId,
    userId: member.userId,
    year: parsed.data.year,
    ...(parsed.data.title ? { title: parsed.data.title } : {}),
  });
  return NextResponse.json({ entry }, { status: 201 });
}
