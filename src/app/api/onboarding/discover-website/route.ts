import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";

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
  const municipalityName = body.municipalityName;
  if (!municipalityName || typeof municipalityName !== "string") {
    return NextResponse.json(
      { error: "municipalityName is required" },
      { status: 400 },
    );
  }

  const { websiteDiscoveryService } = getContainer();
  const websiteUrl =
    await websiteDiscoveryService.discoverWebsite(municipalityName);
  return NextResponse.json({ websiteUrl });
}
