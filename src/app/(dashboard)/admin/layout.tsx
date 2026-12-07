import { requireMunicipalityId } from "../require-municipality";

export default async function RequireMunicipalityLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireMunicipalityId();
  return children;
}
