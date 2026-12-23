import { AsyncLocalStorage } from "node:async_hooks";
import type { UsagePurpose } from "@/domain/entities/ai-usage";

export type { UsagePurpose };

/** Who and what the model calls made inside a scope are for. */
export interface UsageScope {
  userId: string | null;
  municipalityId: string | null;
  chronicleEntryId: string | null;
  purpose: UsagePurpose;
}

const OUTSIDE: UsageScope = {
  userId: null,
  municipalityId: null,
  chronicleEntryId: null,
  purpose: "other",
};

const storage = new AsyncLocalStorage<UsageScope>();

/**
 * Runs `fn` with model calls attributed to `scope`, merged into the scope
 * around it: an inner scope that sets only `purpose` keeps the outer ids. A
 * value left `undefined` keeps the outer one; `null` clears it. The scope
 * follows everything `fn` starts – awaits, timers, promises awaited later.
 */
export function withUsageScope<T>(scope: Partial<UsageScope>, fn: () => T): T {
  const set = Object.fromEntries(
    Object.entries(scope).filter(([, value]) => value !== undefined),
  ) as Partial<UsageScope>;
  return storage.run({ ...currentUsageScope(), ...set }, fn);
}

/** The scope of the code running now: all nulls and `other` outside any. */
export function currentUsageScope(): UsageScope {
  return storage.getStore() ?? OUTSIDE;
}

export function inUsageScope(): boolean {
  return storage.getStore() !== undefined;
}
