import { NextResponse } from "next/server";
import { z } from "zod";
import { afterResponse } from "@/app/api/_lib/keep-alive";
import { sessionMember } from "@/app/api/_lib/session";
import { getContainer } from "@/container";
import { startWebsiteCrawl } from "@/application/use-cases/start-municipality-background-work";
import { forgetPublicData } from "@/application/public-data/load-public-data";
import { isPrivateUrl } from "@/lib/url-safety";
import { AI_MODEL_OPTIONS, DEFAULT_WRITING_MODEL_ID } from "@/lib/constants";
import { withUsageScope } from "@/lib/usage-scope";

type Params = { params: Promise<{ id: string }> };

const PUBLIC_WEBSITE =
  "Zadejte veřejnou adresu webu obce, např. https://www.obec.cz.";

/** Fields the municipality page edits; "" clears a field. */
const updateSchema = z
  .object({
    websiteUrl: z
      .string()
      .max(500, PUBLIC_WEBSITE)
      .url(PUBLIC_WEBSITE)
      .refine(
        (u) => /^https?:\/\//i.test(u) && !isPrivateUrl(u),
        PUBLIC_WEBSITE,
      )
      .or(z.literal("")),
    munipolisSlug: z
      .string()
      .max(100)
      .regex(
        /^[a-z0-9-]+$/,
        "Jen malá písmena bez diakritiky, číslice a pomlčky, např. obecracice.",
      )
      .or(z.literal("")),
    cisObce: z
      .string()
      .regex(/^\d{6}$/, "Kód obce má 6 číslic, např. 548111.")
      .or(z.literal("")),
    nutsOkres: z
      .string()
      .regex(/^CZ\d{4}$/, "Kód okresu má tvar CZ a 4 číslice, např. CZ0633.")
      .or(z.literal("")),
    aiModelId: z.enum(
      AI_MODEL_OPTIONS.map((o) => o.value) as [string, ...string[]],
      "Tento model pro psaní aplikace nenabízí.",
    ),
  })
  .partial()
  .strict();

/** Fields the public data is read by. */
const PUBLIC_DATA_FIELDS = ["munipolisSlug", "cisObce", "nutsOkres"];

/** The first problem, in Czech when the field has its own message. */
function firstError(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue?.code === "invalid_union") {
    // A field that is neither valid nor "": the field's own message.
    const inner = issue.errors.flat()[0];
    if (inner) return inner.message;
  }
  return issue?.code === "unrecognized_keys"
    ? "Tento údaj se tu měnit nedá."
    : (issue?.message ?? "Neplatné údaje.");
}

export async function GET(_request: Request, { params }: Params) {
  const { id } = await params;
  const access = await sessionMember(id);
  if (!access.ok) return access.response;
  const municipality = await getContainer().municipalityRepository.findById(id);
  if (!municipality) {
    return NextResponse.json({ error: "Obec nenalezena" }, { status: 404 });
  }
  return NextResponse.json({
    municipality,
    defaultAiModelId: DEFAULT_WRITING_MODEL_ID,
  });
}

export async function PATCH(request: Request, { params }: Params) {
  const { id } = await params;
  const access = await sessionMember(id);
  if (!access.ok) return access.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Neplatný formát požadavku" },
      { status: 400 },
    );
  }
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: firstError(parsed.error) },
      { status: 400 },
    );
  }

  const data = Object.fromEntries(
    Object.entries(parsed.data).map(([k, v]) => [k, v === "" ? null : v]),
  );
  const container = getContainer();
  const before = await container.municipalityRepository.findById(id);
  const municipality = await container.municipalityRepository.update(id, data);

  // Public data read with the old codes is not served again.
  if (PUBLIC_DATA_FIELDS.some((field) => field in data)) {
    forgetPublicData(id);
  }

  // A new website is read right away (in the background).
  if (data.websiteUrl && data.websiteUrl !== before?.websiteUrl) {
    await startWebsiteCrawl(container, id, access.userId, (task) =>
      afterResponse(() =>
        // The user's reading of the website, for no chronicle.
        withUsageScope(
          {
            userId: access.userId,
            municipalityId: id,
            chronicleEntryId: null,
            purpose: "website",
          },
          task,
        ),
      ),
    );
  }
  return NextResponse.json({ municipality });
}
