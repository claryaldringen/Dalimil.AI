import { SessionProvider } from "next-auth/react";

export default function OnboardingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <SessionProvider>
      <div className="bg-muted/50 flex min-h-screen items-center justify-center p-4">
        <div className="w-full max-w-2xl">{children}</div>
      </div>
    </SessionProvider>
  );
}
