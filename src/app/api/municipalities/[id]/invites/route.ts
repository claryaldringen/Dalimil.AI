import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { sessionMember } from "@/app/api/_lib/session";
import { getContainer } from "@/container";

type Params = { params: Promise<{ id: string }> };

/** How long an invitation admits its person. */
const VALID_FOR_MS = 7 * 24 * 60 * 60 * 1000;

/** The invitations still waiting for their person. */
export async function GET(_request: Request, { params }: Params) {
  const { id } = await params;
  const access = await sessionMember(id);
  if (!access.ok) return access.response;
  const now = new Date();
  const invites = await getContainer().inviteRepository.findByMunicipality(id);
  return NextResponse.json({
    invites: invites
      .filter((i) => !i.usedAt && i.expiresAt > now)
      .map((i) => ({ id: i.id, token: i.token, expiresAt: i.expiresAt })),
  });
}

/** A new invitation; the page shows its link (/invite/{token}). */
export async function POST(_request: Request, { params }: Params) {
  const { id } = await params;
  const access = await sessionMember(id);
  if (!access.ok) return access.response;
  const invite = await getContainer().inviteRepository.create({
    municipalityId: id,
    token: randomBytes(16).toString("hex"),
    createdBy: access.userId,
    expiresAt: new Date(Date.now() + VALID_FOR_MS),
  });
  return NextResponse.json(
    {
      invite: {
        id: invite.id,
        token: invite.token,
        expiresAt: invite.expiresAt,
      },
    },
    { status: 201 },
  );
}
