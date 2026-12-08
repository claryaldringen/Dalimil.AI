import Link from "next/link";
import { redirect } from "next/navigation";
import { getContainer } from "@/container";
import { requireUser } from "@/app/(dashboard)/current-user";
import { getInviteStatus } from "@/application/use-cases/register-user";
import { AcceptInviteCard } from "@/components/invite/accept-invite-card";
import { Button } from "@/components/ui/button";
import { INVITE_NO_LONGER_VALID } from "@/lib/invites";

/**
 * An invitation for a signed-in user (a signed-out one signs in first and
 * comes back, or registers with it from the sign-in page).
 */
export default async function InvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const user = await requireUser();
  const container = getContainer();

  // A member already goes straight in; the invitation stays for its person.
  const invite = await container.inviteRepository.findByToken(token);
  if (
    invite &&
    (await container.municipalityMemberRepository.isMember(
      user.id,
      invite.municipalityId,
    ))
  ) {
    redirect(`/municipalities/${invite.municipalityId}`);
  }

  const status = await getInviteStatus(container, token);
  if (status.status === "valid") {
    return (
      <AcceptInviteCard
        token={token}
        municipalityName={status.municipalityName}
      />
    );
  }
  return (
    <div className="mx-auto mt-16 max-w-md space-y-4 rounded-lg border p-6">
      <h1 className="text-xl font-semibold">{INVITE_NO_LONGER_VALID}</h1>
      <p className="text-muted-foreground text-sm">
        Napište tomu, kdo vás pozval – na stránce obce vytvoří nový odkaz.
      </p>
      <Button asChild variant="outline">
        <Link href="/">Zpět na kroniky</Link>
      </Button>
    </div>
  );
}
