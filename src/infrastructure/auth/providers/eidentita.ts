import type { OIDCConfig } from "next-auth/providers";

export default function EIdentita(): OIDCConfig<{
  sub: string;
  name?: string;
  email?: string;
}> {
  return {
    id: "eidentita",
    name: "eIdentita",
    type: "oidc",
    issuer: "https://nia.eidentita.cz/FPSTS/FederationMetadata/2007-06/",
    clientId: process.env.EIDENTITA_CLIENT_ID,
    clientSecret: process.env.EIDENTITA_CLIENT_SECRET,
    authorization: {
      params: {
        scope: "openid profile email",
      },
    },
    profile(profile) {
      return {
        id: profile.sub,
        name: profile.name ?? null,
        email: profile.email ?? null,
      };
    },
  };
}
