"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useChronicleList } from "@/components/workspace/chronicle-list-context";
import { czechPlural } from "@/lib/activity";

/** What deleting the municipality takes with it, in one sentence. */
export function deletionSentence(summary: {
  chronicles: number;
  materials: number;
}): string {
  const parts = [
    summary.chronicles > 0 &&
      czechPlural(summary.chronicles, "kronika", "kroniky", "kronik"),
    summary.materials > 0 &&
      czechPlural(summary.materials, "podklad", "podklady", "podkladů"),
  ].filter(Boolean);
  if (parts.length === 0) return "Obec zatím nemá žádné kroniky ani podklady.";
  return `Smaže se i ${parts.join(" a ")}.`;
}

/**
 * "Opustit obec" with an inline confirmation. The last member's leaving
 * deletes the municipality, so the confirmation says what goes.
 */
export function LeaveMunicipality({
  municipalityId,
  municipalityName,
  lastMember,
  summary,
}: {
  municipalityId: string;
  municipalityName: string;
  lastMember: boolean;
  summary: { chronicles: number; materials: number };
}) {
  const router = useRouter();
  const { refresh } = useChronicleList();
  const [confirming, setConfirming] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The page may be old: when the others have left since, the server says
  // so and the confirmation turns into the deletion warning.
  const [last, setLast] = useState({ lastMember, summary, othersLeft: false });

  async function leave() {
    setLeaving(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/municipalities/${municipalityId}/membership`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ deleteIfLast: last.lastMember }),
        },
      );
      if (res.status === 409) {
        const data = (await res.json()) as {
          summary: { chronicles: number; materials: number };
        };
        setLast({ lastMember: true, summary: data.summary, othersLeft: true });
        setLeaving(false);
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      await refresh();
      router.push("/");
    } catch {
      setError("Obec se nepodařilo opustit. Zkuste to prosím znovu.");
      setLeaving(false);
    }
  }

  if (!confirming) {
    return (
      <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
        Opustit obec
      </Button>
    );
  }

  return (
    <div
      role="group"
      aria-label="Potvrzení opuštění obce"
      className="border-destructive/40 bg-destructive/5 space-y-3 rounded-md border p-3 text-sm"
    >
      {last.lastMember ? (
        <p>
          {last.othersLeft && "Mezitím z obce odešli ostatní. "}
          Jste v obci {municipalityName} poslední, takže se obec smaže se vším,
          co k ní patří. {deletionSentence(last.summary)} Vrátit to nepůjde.
        </p>
      ) : (
        <p>
          Opustíte obec {municipalityName}. Ostatní v ní zůstanou a vy k ní
          ztratíte přístup.
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="destructive"
          size="sm"
          disabled={leaving}
          onClick={leave}
        >
          {leaving && <Loader2 className="animate-spin" />}
          {last.lastMember ? "Opustit a smazat obec" : "Ano, opustit obec"}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={leaving}
          onClick={() => {
            setConfirming(false);
            setError(null);
          }}
        >
          Zrušit
        </Button>
      </div>
    </div>
  );
}
