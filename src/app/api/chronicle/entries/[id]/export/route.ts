import { NextResponse } from "next/server";
import { sessionChronicle } from "@/app/api/_lib/session";
import { getContainer } from "@/container";
import {
  chronicleAsDocx,
  chronicleAsText,
} from "@/infrastructure/export/chronicle-export";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const access = await sessionChronicle(id);
  if (!access.ok) return access.response;
  const { entry } = access;
  const container = getContainer();

  const municipality = await container.municipalityRepository.findById(
    entry.municipalityId,
  );
  const municipalityName = municipality?.name ?? "";

  const { searchParams } = new URL(request.url);
  const format = searchParams.get("format") ?? "txt";
  const baseName = `kronika-${entry.year}-${entry.id.slice(0, 8)}`;
  const subtitle = `${municipalityName} – ${entry.period ?? entry.year}`;
  const content = entry.content ?? "";

  if (format === "txt") {
    const body = `${entry.title}\n${subtitle}\n\n${chronicleAsText(content)}`;
    return new Response(body, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": `attachment; filename="${baseName}.txt"`,
      },
    });
  }

  if (format === "md") {
    const header = `# ${entry.title}\n\n**${municipalityName}** – ${entry.period ?? entry.year}\n\n`;
    return new Response(header + content, {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="${baseName}.md"`,
      },
    });
  }

  if (format === "docx") {
    const buffer = await chronicleAsDocx({
      title: entry.title,
      subtitle,
      markdown: content,
    });
    return new Response(new Uint8Array(buffer), {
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
