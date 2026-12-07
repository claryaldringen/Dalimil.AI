import Link from "next/link";
import { getContainer } from "@/container";
import { getInviteStatus } from "@/application/use-cases/register-user";
import { RegisterForm } from "@/components/auth/register-form";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const INVITE_PROBLEMS = {
  "not-found":
    "Tuhle pozvánku jsme nenašli. Zkontrolujte, že jste zkopírovali celý odkaz.",
  used: "Tuhle pozvánku už někdo použil.",
  expired: "Platnost pozvánky vypršela.",
} as const;

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string | string[] }>;
}) {
  const { invite } = await searchParams;
  const token = typeof invite === "string" ? invite.trim().slice(0, 200) : "";

  if (!token) return <RegisterForm invite={null} />;

  const result = await getInviteStatus(getContainer(), token);
  if (result.status === "valid") {
    return (
      <RegisterForm
        invite={{ token, municipalityName: result.municipalityName }}
      />
    );
  }

  return (
    <Card>
      <CardHeader className="text-center">
        <CardTitle className="text-2xl">Pozvánka neplatí</CardTitle>
        <CardDescription>{INVITE_PROBLEMS[result.status]}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-muted-foreground text-center text-sm">
          Požádejte toho, kdo vás pozval, o nový odkaz. Pokud chcete začít
          kroniku pro svou obec, zaregistrujte se bez pozvánky.
        </p>
        <div className="flex flex-col gap-2">
          <Button asChild variant="outline">
            <Link href="/register">Zaregistrovat se bez pozvánky</Link>
          </Button>
          <Button asChild variant="ghost">
            <Link href="/login">Přihlásit se</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
