import { NextResponse } from "next/server";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Aktuální heslo je povinné"),
  newPassword: z.string().min(8, "Nové heslo musí mít alespoň 8 znaků"),
});

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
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

  const parsed = changePasswordSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }

  const container = getContainer();
  const user = await container.userRepository.findById(session.user.id);
  if (!user) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  // OAuth users without a password cannot change password
  if (!user.hashedPassword) {
    return NextResponse.json(
      { error: "Změna hesla není dostupná pro účty přihlášené přes OAuth" },
      { status: 400 },
    );
  }

  const passwordMatch = await bcrypt.compare(
    parsed.data.currentPassword,
    user.hashedPassword,
  );
  if (!passwordMatch) {
    return NextResponse.json(
      { error: "Nesprávné aktuální heslo" },
      { status: 400 },
    );
  }

  const hashedPassword = await bcrypt.hash(parsed.data.newPassword, 12);
  await container.userRepository.update(session.user.id, { hashedPassword });

  return NextResponse.json({ success: true });
}
