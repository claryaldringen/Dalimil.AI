import { requireFirstMunicipalityId } from "../current-user";

export default async function RequireMunicipalityLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireFirstMunicipalityId();
  return children;
}
