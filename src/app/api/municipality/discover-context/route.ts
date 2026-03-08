import { NextResponse, after } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { discoverMunicipalityContext } from "@/application/use-cases/discover-municipality-context";

export async function POST() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!session.user.municipalityId) {
    return NextResponse.json(
      { error: "No municipality assigned" },
      { status: 403 },
    );
  }
  const municipalityId = session.user.municipalityId;
  const container = getContainer();

  // Mark as starting
  await container.municipalityRepository.update(municipalityId, {
    contextDiscoveryStep: "fetching",
    contextDiscoveryDetail: null,
  });

  // Run in background
  const userId = session.user.id;
  after(async () => {
    try {
      console.log("[discover-context] after() started");
      await discoverMunicipalityContext(
        {
          municipalityRepository: container.municipalityRepository,
          knowledgeItemRepository: container.knowledgeItemRepository,
          municipalitySourceRepository: container.municipalitySourceRepository,
          contextDiscoveryService: container.contextDiscoveryService,
          chmuService: container.chmuService,
        },
        municipalityId,
        userId,
      );
      console.log("[discover-context] after() completed");
    } catch (e) {
      console.error("[discover-context] after() failed:", e);
      await container.municipalityRepository.update(municipalityId, {
        contextDiscoveryStep: "error",
        contextDiscoveryDetail:
          e instanceof Error ? e.message : "Neznámá chyba",
      });
    }
  });

  return NextResponse.json({ success: true });
}

export async function GET() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!session.user.municipalityId) {
    return NextResponse.json(
      { error: "No municipality assigned" },
      { status: 403 },
    );
  }

  const container = getContainer();
  const municipality = await container.municipalityRepository.findById(
    session.user.municipalityId,
  );

  if (!municipality) {
    return NextResponse.json(
      { error: "Municipality not found" },
      { status: 404 },
    );
  }

  return NextResponse.json({
    context: municipality.context,
    contextDiscoveryStep: municipality.contextDiscoveryStep,
    contextDiscoveryDetail: municipality.contextDiscoveryDetail,
  });
}
