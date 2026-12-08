"use client";

import { useState, useEffect } from "react";
import { signIn, getProviders } from "next-auth/react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { registerSchema, type RegisterInput } from "@/application/validators";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Separator } from "@/components/ui/separator";

const PROVIDER_LABELS: Record<string, string> = {
  google: "Registrovat přes Google",
  bankid: "Registrovat přes BankID",
  eidentita: "Registrovat přes eIdentitu",
};

export interface RegisterInvite {
  token: string;
  municipalityName: string;
}

export function RegisterForm({ invite }: { invite: RegisterInvite | null }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [oauthProviders, setOauthProviders] = useState<
    { id: string; name: string }[]
  >([]);

  const form = useForm<RegisterInput>({
    resolver: zodResolver(registerSchema),
    defaultValues: { name: "", email: "", password: "", confirmPassword: "" },
  });

  useEffect(() => {
    void getProviders().then((providers) => {
      if (!providers) return;
      setOauthProviders(
        Object.values(providers).filter((p) => p.id !== "credentials"),
      );
    });
  }, []);

  async function onSubmit(data: RegisterInput) {
    setError(null);
    const res = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...data, inviteToken: invite?.token }),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Registrace se nezdařila");
      return;
    }

    // Sign the new user in right away. Dalimil then sets up their
    // municipality in the chat, or invited users go straight to the chronicles.
    const result = await signIn("credentials", {
      email: data.email,
      password: data.password,
      redirect: false,
    });
    router.push(result?.error ? "/login" : "/");
  }

  return (
    <Card>
      <CardHeader className="text-center">
        <CardTitle className="text-2xl">Registrace</CardTitle>
        <CardDescription>
          {invite
            ? `Připojíte se k obci ${invite.municipalityName}. Po registraci rovnou uvidíte její kroniky.`
            : "Vytvořte si účet v Dalimil.AI"}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            {error && (
              <p className="text-destructive text-center text-sm">{error}</p>
            )}
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Jméno</FormLabel>
                  <FormControl>
                    <Input placeholder="Jan Novák" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Email</FormLabel>
                  <FormControl>
                    <Input type="email" placeholder="jan@obec.cz" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="password"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Heslo</FormLabel>
                  <FormControl>
                    <PasswordInput autoComplete="new-password" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="confirmPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Potvrzení hesla</FormLabel>
                  <FormControl>
                    <PasswordInput autoComplete="new-password" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button
              type="submit"
              className="w-full"
              disabled={form.formState.isSubmitting}
            >
              {form.formState.isSubmitting
                ? "Registrace..."
                : "Zaregistrovat se"}
            </Button>
          </form>
        </Form>

        {!invite && oauthProviders.length > 0 && (
          <>
            <div className="relative my-4">
              <Separator />
              <span className="bg-card text-muted-foreground absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 px-2 text-xs">
                nebo
              </span>
            </div>
            <div className="space-y-2">
              {oauthProviders.map((provider) => (
                <Button
                  key={provider.id}
                  variant="outline"
                  className="w-full"
                  onClick={() => signIn(provider.id, { callbackUrl: "/" })}
                >
                  {PROVIDER_LABELS[provider.id] ??
                    `Registrovat přes ${provider.name}`}
                </Button>
              ))}
            </div>
          </>
        )}

        <p className="text-muted-foreground mt-4 text-center text-sm">
          Máte účet?{" "}
          <Link
            href={
              invite
                ? `/login?callbackUrl=${encodeURIComponent(`/invite/${invite.token}`)}`
                : "/login"
            }
            className="text-primary underline"
          >
            Přihlásit se
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
