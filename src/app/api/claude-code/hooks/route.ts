import { NextResponse } from "next/server";
import { getContainer } from "@/container";
import { NotFoundError } from "@/domain/errors";
import {
  handleClaudeCodeHook,
  hookInputSchema,
} from "@/application/use-cases/handle-claude-code-hook";
import { authenticateBearer } from "../../_lib/bearer";

/** Receives the conversation from the Claude Code plugin's hooks. */

const MAX_BODY_CHARS = 200_000;

export async function POST(request: Request) {
  const auth = await authenticateBearer(request);
  if (!auth) {
    return NextResponse.json({ error: "Neplatný token." }, { status: 401 });
  }
  if (!auth.municipalityId) {
    return NextResponse.json({}, { status: 200 });
  }

  const body = await request.text();
  if (body.length > MAX_BODY_CHARS) {
    return NextResponse.json(
      { error: "Příliš velký požadavek." },
      { status: 413 },
    );
  }
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: "Neplatný JSON." }, { status: 400 });
  }
  const parsed = hookInputSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Neplatný vstup hooku." },
      { status: 400 },
    );
  }

  try {
    const output = await handleClaudeCodeHook(
      getContainer(),
      { tokenId: auth.tokenId, municipalityId: auth.municipalityId },
      parsed.data,
    );
    return NextResponse.json(output);
  } catch (e) {
    if (e instanceof NotFoundError) {
      return NextResponse.json(
        { error: "Kronika nenalezena." },
        { status: 404 },
      );
    }
    throw e;
  }
}
