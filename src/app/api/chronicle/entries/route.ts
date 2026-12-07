import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { createChronicleSchema } from "@/application/validators/chronicle-entry";
import { createChronicle } from "@/application/use-cases/create-chronicle";
import { listChronicles } from "@/application/use-cases/list-chronicles";

export async function GET() {
  const session = await auth();
  if (!session?.user?.municipalityId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const entries = await listChronicles(
    getContainer(),
    session.user.municipalityId,
  );
  return NextResponse.json({ entries });
}

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.municipalityId) {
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
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }

  const entry = await createChronicle(getContainer(), {
    municipalityId: session.user.municipalityId,
    userId: session.user.id,
    ...parsed.data,
  });
  return NextResponse.json({ entry }, { status: 201 });
}
