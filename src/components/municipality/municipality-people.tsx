"use client";

import { useState } from "react";
import { Check, Copy, Loader2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { inviteLink } from "@/lib/invites";
import { LeaveMunicipality } from "./leave-municipality";
import { czechDate, send } from "./materials-shared";
import { MunicipalitySection } from "./municipality-section";

export interface Member {
  id: string;
  name: string | null;
  email: string;
  you: boolean;
}

export interface OpenInvite {
  id: string;
  token: string;
  expiresAt: string;
}

/** An invitation's link with a copy button, shown in place. */
function InviteLinkRow({
  invite,
  onCancel,
}: {
  invite: OpenInvite;
  onCancel: () => Promise<string | null>;
}) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const link = inviteLink(window.location.origin, invite.token);

  return (
    <li className="space-y-1 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          readOnly
          aria-label="Odkaz s pozvánkou"
          value={link}
          onFocus={(e) => e.target.select()}
          className="min-w-0 flex-1 font-mono text-xs"
        />
        <Button
          variant="outline"
          size="sm"
          aria-label="Kopírovat odkaz"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(link);
              setCopied(true);
            } catch {
              setError(
                "Odkaz se nepodařilo zkopírovat – označte ho a zkopírujte ručně.",
              );
            }
          }}
        >
          {copied ? <Check /> : <Copy />}
          {copied ? "Zkopírováno" : "Kopírovat"}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={async () => setError(await onCancel())}
        >
          Zrušit
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">
        Platí do {czechDate(invite.expiresAt)} pro jednoho člověka. Pošlete ho
        tomu, koho chcete pozvat.
      </p>
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
    </li>
  );
}

/** A member with "Odebrat z obce", asked in place. */
function MemberRow({
  municipalityId,
  member,
  onRemoved,
}: {
  municipalityId: string;
  member: Member;
  onRemoved: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = member.name || member.email;

  return (
    <li className="space-y-2 py-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="min-w-0">
          <span className="font-medium">{name}</span>
          {member.you && <span className="text-muted-foreground"> (vy)</span>}
          {member.name && (
            <span className="text-muted-foreground ml-2">{member.email}</span>
          )}
        </p>
        {!member.you && !asking && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Odebrat z obce: ${name}`}
            onClick={() => setAsking(true)}
          >
            Odebrat z obce
          </Button>
        )}
      </div>
      {asking && (
        <div className="flex flex-wrap items-center gap-2">
          <span>
            {name} ztratí přístup k obci a jejím kronikám. Účet zůstane.
          </span>
          <Button
            variant="destructive"
            size="sm"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const failed = await send(
                `/api/municipalities/${municipalityId}/members/${member.id}`,
                { method: "DELETE" },
                "Člověka se nepodařilo odebrat.",
              );
              setBusy(false);
              if (failed) setError(failed);
              else onRemoved();
            }}
          >
            Odebrat
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              setAsking(false);
              setError(null);
            }}
          >
            Nechat
          </Button>
          {error && (
            <p role="alert" className="text-destructive w-full text-xs">
              {error}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

/** Who has access, invitations, and leaving the municipality. */
export function MunicipalityPeople({
  municipalityId,
  municipalityName,
  members: initialMembers,
  invites: initialInvites,
  summary,
}: {
  municipalityId: string;
  municipalityName: string;
  members: Member[];
  invites: OpenInvite[];
  summary: { chronicles: number; materials: number };
}) {
  const [members, setMembers] = useState(initialMembers);
  const [invites, setInvites] = useState(initialInvites);
  const [inviting, setInviting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function invite() {
    setInviting(true);
    setError(null);
    try {
      const res = await fetch(`/api/municipalities/${municipalityId}/invites`, {
        method: "POST",
      });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { invite: OpenInvite };
      setInvites((list) => [body.invite, ...list]);
    } catch {
      setError("Pozvánku se nepodařilo vytvořit. Zkuste to znovu.");
    } finally {
      setInviting(false);
    }
  }

  return (
    <MunicipalitySection
      id="people"
      title="Lidé s přístupem"
      action={
        <Button
          variant="outline"
          size="sm"
          disabled={inviting}
          onClick={invite}
        >
          {inviting ? <Loader2 className="animate-spin" /> : <UserPlus />}
          Pozvat
        </Button>
      }
    >
      {error && (
        <p role="alert" className="text-destructive mb-2 text-xs">
          {error}
        </p>
      )}
      {invites.length > 0 && (
        <ul aria-label="Pozvánky" className="mb-2 divide-y">
          {invites.map((i) => (
            <InviteLinkRow
              key={i.id}
              invite={i}
              onCancel={async () => {
                const failed = await send(
                  `/api/municipalities/${municipalityId}/invites/${i.id}`,
                  { method: "DELETE" },
                  "Pozvánku se nepodařilo zrušit.",
                );
                if (!failed) {
                  setInvites((list) => list.filter((x) => x.id !== i.id));
                }
                return failed;
              }}
            />
          ))}
        </ul>
      )}
      <ul aria-label="Lidé s přístupem" className="mb-4 divide-y">
        {members.map((m) => (
          <MemberRow
            key={m.id}
            municipalityId={municipalityId}
            member={m}
            onRemoved={() =>
              setMembers((list) => list.filter((x) => x.id !== m.id))
            }
          />
        ))}
      </ul>
      <LeaveMunicipality
        municipalityId={municipalityId}
        municipalityName={municipalityName}
        lastMember={members.length <= 1}
        summary={summary}
      />
    </MunicipalitySection>
  );
}
