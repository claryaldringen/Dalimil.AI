import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";

function isPrivateUrl(urlString: string): boolean {
  try {
    const url = new URL(urlString);
    const hostname = url.hostname;
    // Block private IPs, localhost, and link-local
    if (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname === "0.0.0.0" ||
      hostname.startsWith("10.") ||
      hostname.startsWith("192.168.") ||
      hostname.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(hostname)
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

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
