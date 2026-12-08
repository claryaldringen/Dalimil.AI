"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useChronicleList } from "@/components/workspace/chronicle-list-context";
import { INVITE_NO_LONGER_VALID } from "@/lib/invites";

/** "Pozvánka do obce {obec}" with "Přijmout", in the main panel. */
export function AcceptInviteCard({
  token,
  municipalityName,
}: {
  token: string;
  municipalityName: string;
}) {
  const router = useRouter();
  const { refresh } = useChronicleList();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/invites/${token}/accept`, {
        method: "POST",
      });
      const body = (await res.json()) as {
        municipalityId?: string;
        error?: string;
      };
      if (!res.ok || !body.municipalityId) {
        setError(body.error ?? INVITE_NO_LONGER_VALID);
        setBusy(false);
        return;
      }
      await refresh();
      router.push(`/municipalities/${body.municipalityId}`);
    } catch {
      setError("Pozvánku se nepodařilo přijmout. Zkuste to znovu.");
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto mt-16 max-w-md space-y-4 rounded-lg border p-6">
      <h1 className="text-xl font-semibold">
        Pozvánka do obce {municipalityName}
      </h1>
      <p className="text-muted-foreground text-sm">
        Po přijetí uvidíte kroniky obce a podklady k nim a budete je moct psát s
        Dalimilem spolu s ostatními.
      </p>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <Button onClick={accept} disabled={busy}>
        {busy && <Loader2 className="animate-spin" />}
        Přijmout
      </Button>
    </div>
  );
}
