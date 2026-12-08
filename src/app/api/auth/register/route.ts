import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { registerSchema } from "@/application/validators";
import {
  RegistrationError,
  registerUser,
} from "@/application/use-cases/register-user";
import { getContainer } from "@/container";

const inviteTokenSchema = z.object({
  inviteToken: z.string().min(1).max(200).optional(),
});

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

  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }
  const invite = inviteTokenSchema.safeParse(body);
  if (!invite.success) {
    return NextResponse.json(
      { error: "Neplatná nebo vypršená pozvánka" },
      { status: 400 },
    );
  }

  const container = getContainer();
  try {
    const result = await registerUser(
      {
        userRepository: container.userRepository,
        inviteRepository: container.inviteRepository,
        municipalityMemberRepository: container.municipalityMemberRepository,
        hashPassword: (password) => bcrypt.hash(password, 12),
      },
      {
        name: parsed.data.name,
        email: parsed.data.email,
        password: parsed.data.password,
        inviteToken: invite.data.inviteToken,
      },
    );
    return NextResponse.json(
      { success: true, joinedMunicipality: result.joinedMunicipality },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof RegistrationError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.code === "EMAIL_TAKEN" ? 409 : 400 },
      );
    }
    return NextResponse.json(
      { error: "Interní chyba serveru" },
      { status: 500 },
    );
  }
}
