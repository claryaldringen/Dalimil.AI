import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { isPrivateUrl } from "@/infrastructure/scraping/url-validator";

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
  const websiteUrl = body.websiteUrl;
  if (!websiteUrl || typeof websiteUrl !== "string") {
    return NextResponse.json(
      { error: "websiteUrl is required" },
      { status: 400 },
    );
  }

  try {
    new URL(websiteUrl);
  } catch {
    return NextResponse.json({ error: "Invalid URL" }, { status: 400 });
  }

  if (isPrivateUrl(websiteUrl)) {
    return NextResponse.json({ error: "Invalid URL" }, { status: 400 });
  }

  const { websiteDiscoveryService } = getContainer();
  const data = await websiteDiscoveryService.scrapeData(websiteUrl);
  return NextResponse.json({ data });
}
