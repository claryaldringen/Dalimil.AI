import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      municipalityId: string | null;
      onboardingCompleted: boolean;
    } & DefaultSession["user"];
  }

  interface User {
    municipalityId?: string | null;
    onboardingCompleted?: boolean;
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    municipalityId?: string | null;
    onboardingCompleted?: boolean;
  }
}
