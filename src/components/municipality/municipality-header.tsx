import Link from "next/link";
import { PenLine } from "lucide-react";
import type { Municipality } from "@/domain/entities";
import { Header } from "@/components/layout/header";
import { Button } from "@/components/ui/button";

/** The website without its scheme and trailing slash, as people write it. */
export function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//i, "").replace(/\/$/, "");
}

/** Name, district and website of the municipality, and a new chronicle. */
export function MunicipalityHeader({
  municipality,
}: {
  municipality: Pick<Municipality, "id" | "name" | "district" | "websiteUrl">;
}) {
  const { district, websiteUrl } = municipality;
  return (
    <>
      <Header
        title={municipality.name}
        description={
          (district || websiteUrl) && (
            <>
              {district && `okres ${district}`}
              {district && websiteUrl && ", "}
              {websiteUrl && (
                <a
                  href={websiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-foreground underline-offset-2 hover:underline"
                >
                  {displayUrl(websiteUrl)}
                </a>
              )}
            </>
          )
        }
      />
      <div className="mx-auto max-w-3xl px-4 pt-6 sm:px-6">
        <Button asChild>
          <Link href={`/new?municipality=${municipality.id}`}>
            <PenLine />
            Nová kronika pro {municipality.name}
          </Link>
        </Button>
      </div>
    </>
  );
}
