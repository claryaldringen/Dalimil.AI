import { NextResponse, after } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { completeOnboardingSchema } from "@/application/validators/onboarding";
import { completeOnboarding } from "@/application/use-cases/complete-onboarding";
import { startMunicipalityBackgroundWork } from "@/application/use-cases/start-municipality-background-work";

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
  const parsed = completeOnboardingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }

  const container = getContainer();
  const municipalityId = await completeOnboarding(
    {
      municipalityRepository: container.municipalityRepository,
      userRepository: container.userRepository,
      knowledgeItemRepository: container.knowledgeItemRepository,
    },
    session.user.id,
    session.user.municipalityId,
    parsed.data,
  );

  await startMunicipalityBackgroundWork(
    container,
    municipalityId,
    session.user.id,
    (task) => after(task),
  );

  return NextResponse.json({ success: true });
}
