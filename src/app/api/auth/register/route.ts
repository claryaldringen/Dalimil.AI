import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { db } from "@/infrastructure/database/client";
import { users, municipalities } from "@/infrastructure/database/schema";
import { registerSchema } from "@/application/validators";
import { eq } from "drizzle-orm";

export async function POST(request: Request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Neplatný formát požadavku" },
      { status: 400 },
    );
  }

  try {
    const parsed = registerSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0].message },
        { status: 400 },
      );
    }

    const { name, email, password } = parsed.data;

    const [existingUser] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existingUser) {
      return NextResponse.json(
        { error: "Email je již registrován" },
        { status: 409 },
      );
    }

    // For MVP: create a default municipality if none exists
    let [municipality] = await db.select().from(municipalities).limit(1);
    if (!municipality) {
      [municipality] = await db
        .insert(municipalities)
        .values({ name: "Výchozí obec" })
        .returning();
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    // First user for a municipality becomes mayor, subsequent users are readers
    const [existingMunicipalityUser] = await db
      .select()
      .from(users)
      .where(eq(users.municipalityId, municipality.id))
      .limit(1);
    const role = existingMunicipalityUser ? "reader" : "mayor";

    await db.insert(users).values({
      name,
      email,
      hashedPassword,
      role,
      municipalityId: municipality.id,
    });

    return NextResponse.json({ success: true }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "Interní chyba serveru" },
      { status: 500 },
    );
  }
}
