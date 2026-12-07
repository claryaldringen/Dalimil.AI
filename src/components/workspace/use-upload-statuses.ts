"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { UploadState } from "./attachments";

export interface UploadInfo {
  status: UploadState;
  itemsCreated: number;
  errorMessage: string | null;
}

const POLL_MS = 2000;

/**
 * Status of uploads shown in the chat. Unknown ids are fetched once, uploads
 * that are still being read are polled every 2 s.
 */
export function useUploadStatuses(ids: string[]) {
  const [infos, setInfos] = useState<Record<string, UploadInfo>>({});
  const latest = useRef(infos);
  useEffect(() => {
    latest.current = infos;
  }, [infos]);

  const key = [...new Set(ids)].sort().join(",");

  useEffect(() => {
    if (!key) return;
    const wanted = key.split(",");
    let cancelled = false;

    const tick = async () => {
      const todo = wanted.filter((id) => {
        const info = latest.current[id];
        return !info || info.status === "processing";
      });
      if (todo.length === 0) return;
      const results = await Promise.all(
        todo.map(async (id): Promise<[string, UploadInfo] | null> => {
          try {
            const res = await fetch(`/api/uploads/${id}`);
            if (res.status === 404) {
              return [
                id,
                {
                  status: "failed",
                  itemsCreated: 0,
                  errorMessage: "Soubor už není k dispozici.",
                },
              ];
            }
            if (!res.ok) return null;
            const { upload } = await res.json();
            return [
              id,
              {
                status: upload.status,
                itemsCreated: upload.itemsCreated ?? 0,
                errorMessage: upload.errorMessage ?? null,
              },
            ];
          } catch {
            return null;
          }
        }),
      );
      if (cancelled) return;
      setInfos((prev) => {
        const next = { ...prev };
        for (const r of results) if (r) next[r[0]] = r[1];
        return next;
      });
    };

    void tick();
    const timer = setInterval(tick, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [key]);

  /** Record a status the client already knows (e.g. from the upload response). */
  const seed = useCallback((id: string, info: UploadInfo) => {
    setInfos((prev) => ({ ...prev, [id]: info }));
  }, []);

  return { infos, seed };
}
