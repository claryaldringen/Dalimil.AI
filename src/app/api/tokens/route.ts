import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import {
  createApiToken,
  listApiTokens,
} from "@/application/use-cases/api-tokens";

const createTokenSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Pojmenujte token")
    .max(60, "Název je příliš dlouhý"),
});

export async function GET() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const tokens = await listApiTokens(getContainer(), session.user.id);
  return NextResponse.json({ tokens });
}

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const parsed = createTokenSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }
  const { token, record } = await createApiToken(getContainer(), {
    userId: session.user.id,
    name: parsed.data.name,
  });
  // The only time the token leaves the server.
  return NextResponse.json({ token, id: record.id }, { status: 201 });
}
