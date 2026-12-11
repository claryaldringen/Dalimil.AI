import { NextResponse } from "next/server";
import { TURN_RUNNING_CODE } from "@/lib/turn-running";

/** A chat's answer while Dalimil is still answering the previous message. */
export function turnRunningResponse(): NextResponse {
  return NextResponse.json(
    {
      error:
        "Dalimil ještě odpovídá na předchozí zprávu. Počkejte, až ji dopíše.",
      code: TURN_RUNNING_CODE,
    },
    { status: 409 },
  );
}
