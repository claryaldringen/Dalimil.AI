import { headers } from "next/headers";
import { Header } from "@/components/layout/header";
import { ConnectTools } from "@/components/connect/connect-tools";

/** The address the user's browser uses for the app, for the install hints. */
async function appUrl(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3007";
  const proto =
    h.get("x-forwarded-proto") ??
    (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}

export default async function ConnectPage() {
  return (
    <div>
      <Header title="Claude Code a další nástroje" />
      <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
        <ConnectTools appUrl={await appUrl()} />
      </div>
    </div>
  );
}
