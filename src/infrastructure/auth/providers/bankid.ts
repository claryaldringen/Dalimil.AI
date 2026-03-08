import type { OIDCConfig } from "next-auth/providers";

export default function BankID(): OIDCConfig<{
  sub: string;
  name?: string;
  email?: string;
}> {
  return {
    id: "bankid",
    name: "BankID",
    type: "oidc",
    issuer: "https://oidc.bankid.cz",
    clientId: process.env.BANKID_CLIENT_ID,
    clientSecret: process.env.BANKID_CLIENT_SECRET,
    profile(profile) {
      return {
        id: profile.sub,
        name: profile.name ?? null,
        email: profile.email ?? null,
      };
    },
  };
}
