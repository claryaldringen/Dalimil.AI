import type { UIMessageStreamWriter, UIMessage } from "ai";
import { czechPlural, mergeActivity, type ActivityItem } from "@/lib/activity";

/**
 * Collects what one tool call goes through and streams each change to the
 * chat as a transient `data-activity` part.
 */
export function createActivityReporter(
  // Any chat's writer: both declare the `activity` data part.
  writer: Pick<UIMessageStreamWriter<UIMessage>, "write">,
  toolCallId: string,
) {
  let items: ActivityItem[] = [];
  return {
    report(item: ActivityItem) {
      items = mergeActivity(items, item);
      writer.write({
        type: "data-activity",
        data: { toolCallId, item },
        transient: true,
      });
    },
    items: () => items,
  };
}

export type ActivityReporter = ReturnType<typeof createActivityReporter>;

/** A tool's result for the model: the activity trail is only for the user. */
export function withoutActivity({ output }: { output: unknown }) {
  const { activity: _activity, ...rest } = output as Record<string, unknown>;
  void _activity;
  return { type: "json" as const, value: rest as never };
}

/** "12 položek", "1 položka", "3 položky". */
export function itemCount(n: number): string {
  return czechPlural(n, "položka", "položky", "položek");
}

/** A URL as a short label: host and path, without the scheme. */
export function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname === "/" ? "" : u.pathname;
    return `${u.host}${path}`;
  } catch {
    return url;
  }
}
