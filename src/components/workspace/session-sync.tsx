"use client";

import { useEffect, useRef } from "react";
import { useSession } from "next-auth/react";

/**
 * Keeps the session token in step with the user's municipality in the
 * database. The token learns about a municipality confirmed in the setup
 * chat only through `update()`; when that did not happen in this browser
 * (another browser, a dropped connection), the API routes that trust the
 * token would refuse uploads and the chronicle chat.
 */
export function SessionSync({
  municipalityId,
}: {
  municipalityId: string | null;
}) {
  const { data: session, status, update } = useSession();
  const refreshedFor = useRef<string | null | undefined>(undefined);
  const sessionMunicipalityId = session?.user?.municipalityId ?? null;

  useEffect(() => {
    if (status !== "authenticated") return;
    if (sessionMunicipalityId === municipalityId) return;
    if (refreshedFor.current === municipalityId) return;
    refreshedFor.current = municipalityId;
    void update();
  }, [status, sessionMunicipalityId, municipalityId, update]);

  return null;
}
