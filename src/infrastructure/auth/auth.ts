import NextAuth from "next-auth";
import type { Provider } from "next-auth/providers";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import bcrypt from "bcryptjs";
import { db } from "../database/client";
import { users } from "../database/schema";
import { eq } from "drizzle-orm";
import BankID from "./providers/bankid";
import EIdentita from "./providers/eidentita";
import "./types";

const isDev = process.env.NODE_ENV === "development";

// Build providers list dynamically based on available env vars
const providers: Provider[] = [
  Credentials({
    name: "credentials",
    credentials: {
      email: { label: "Email", type: "email" },
      password: { label: "Heslo", type: "password" },
    },
    async authorize(credentials) {
      if (!credentials?.email || !credentials?.password) return null;

      const email = credentials.email as string;
      const password = credentials.password as string;

      const [user] = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (!user) return null;

      // OAuth users cannot log in with password
      if (!user.hashedPassword) return null;

      const passwordMatch = await bcrypt.compare(password, user.hashedPassword);
      if (!passwordMatch) return null;

      return {
        id: user.id,
        email: user.email,
        name: user.name,
        municipalityId: user.municipalityId,
        onboardingCompleted: user.onboardingCompleted,
      };
    },
  }),
];

if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
  providers.push(
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    }),
  );
}

if (process.env.BANKID_CLIENT_ID && process.env.BANKID_CLIENT_SECRET) {
  providers.push(BankID());
}

if (process.env.EIDENTITA_CLIENT_ID && process.env.EIDENTITA_CLIENT_SECRET) {
  providers.push(EIdentita());
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  adapter: DrizzleAdapter(db),
  session: {
    strategy: "jwt",
    maxAge: 30 * 24 * 60 * 60, // 30 days
  },
  cookies: isDev
    ? {
        sessionToken: {
          name: "next-auth.session-token",
          options: {
            httpOnly: true,
            sameSite: "lax",
            path: "/",
            secure: false,
          },
        },
      }
    : undefined,
  pages: {
    signIn: "/login",
  },
  providers,
  callbacks: {
    async jwt({ token, user, trigger, account }) {
      // Initial sign-in
      if (user) {
        if (account?.provider === "credentials") {
          // Credentials provider — user object already has custom fields
          token.municipalityId = user.municipalityId;
          token.onboardingCompleted = user.onboardingCompleted;
        } else if (token.sub) {
          // OAuth provider — DrizzleAdapter creates the user but doesn't set custom fields
          // Fetch from DB to get municipalityId, onboardingCompleted
          const [dbUser] = await db
            .select()
            .from(users)
            .where(eq(users.id, token.sub))
            .limit(1);
          if (dbUser) {
            token.municipalityId = dbUser.municipalityId;
            token.onboardingCompleted = dbUser.onboardingCompleted;
          }
        }
      }
      // Re-fetch from DB when session is updated (e.g. after onboarding)
      if (trigger === "update" && token.sub) {
        const [fresh] = await db
          .select()
          .from(users)
          .where(eq(users.id, token.sub))
          .limit(1);
        if (fresh) {
          token.municipalityId = fresh.municipalityId;
          token.onboardingCompleted = fresh.onboardingCompleted;
        }
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.sub!;
        session.user.municipalityId =
          (token.municipalityId as string | null) ?? null;
        session.user.onboardingCompleted =
          (token.onboardingCompleted as boolean) ?? false;
      }
      return session;
    },
  },
});
