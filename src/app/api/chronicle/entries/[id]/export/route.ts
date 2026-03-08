import { NextResponse } from "next/server";
import { Document, Packer, Paragraph, TextRun, HeadingLevel } from "docx";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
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

  const { id } = await params;
  const container = getContainer();
  const entry = await container.chronicleEntryRepository.findById(id);

  if (!entry || entry.municipalityId !== session.user.municipalityId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const municipality = await container.municipalityRepository.findById(
    entry.municipalityId,
  );
  const municipalityName = municipality?.name ?? "";

  const { searchParams } = new URL(request.url);
  const format = searchParams.get("format") ?? "txt";
  const baseName = `kronika-${entry.year}-${entry.id.slice(0, 8)}`;

  if (format === "txt") {
    const header = `${entry.title}\n${municipalityName} — ${entry.period ?? entry.year}\n\n`;
    const body = header + (entry.content ?? "");
    return new Response(body, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": `attachment; filename="${baseName}.txt"`,
      },
    });
  }

  if (format === "md") {
    const header = `# ${entry.title}\n\n**${municipalityName}** — ${entry.period ?? entry.year}\n\n`;
    const body = header + (entry.content ?? "");
    return new Response(body, {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="${baseName}.md"`,
      },
    });
  }

  if (format === "docx") {
    const contentText = entry.content ?? "";
    const contentParagraphs = contentText
      .split("\n\n")
      .filter((para) => para.trim().length > 0)
      .map((para) => new Paragraph({ text: para }));

    const doc = new Document({
      sections: [
        {
          properties: {},
          children: [
            new Paragraph({
              text: entry.title,
              heading: HeadingLevel.HEADING_1,
            }),
            new Paragraph({
              children: [
                new TextRun({
                  text: `${municipalityName} — ${entry.period ?? entry.year}`,
                  italics: true,
                }),
              ],
            }),
            new Paragraph({}),
            ...contentParagraphs,
          ],
        },
      ],
    });

    const buffer = await Packer.toBuffer(doc);
    const uint8 = new Uint8Array(buffer);

    return new Response(uint8, {
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${baseName}.docx"`,
      },
    });
  }

  return NextResponse.json(
    { error: "Unsupported format. Use: txt, md, docx" },
    { status: 400 },
  );
}
