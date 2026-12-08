import { requireUser } from "../current-user";

export default async function ConnectLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireUser();
  return children;
}
