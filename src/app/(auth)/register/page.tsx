"use client";

import { useState, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { registerSchema, type RegisterInput } from "@/application/validators";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { Badge } from "@/components/ui/badge";

interface InviteInfo {
  valid: boolean;
  municipalityName: string;
  role: string;
}

const ROLE_LABELS: Record<string, string> = {
  reader: "Čtenář",
  chronicler: "Kronikář",
  mayor: "Starosta",
};

export default function RegisterPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const inviteToken = searchParams.get("invite");
  const [error, setError] = useState<string | null>(null);
  const [inviteInfo, setInviteInfo] = useState<InviteInfo | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const form = useForm<RegisterInput>({
    resolver: zodResolver(registerSchema),
    defaultValues: { name: "", email: "", password: "", confirmPassword: "" },
  });

  useEffect(() => {
    if (!inviteToken) return;

    async function validateInvite() {
      try {
        const res = await fetch(`/api/invites/${inviteToken}`);
        if (res.ok) {
          const data = (await res.json()) as InviteInfo;
          setInviteInfo(data);
        } else {
          const data = await res.json().catch(() => null);
          setInviteError(
            (data as { error?: string } | null)?.error ?? "Neplatná pozvánka",
          );
        }
      } catch {
        setInviteError("Nepodařilo se ověřit pozvánku");
      }
    }

    void validateInvite();
  }, [inviteToken]);

  async function onSubmit(data: RegisterInput) {
    setError(null);
    const res = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...data,
        ...(inviteToken ? { inviteToken } : {}),
      }),
    });

    if (!res.ok) {
      const body = await res.json();
      setError(body.error ?? "Registrace se nezdařila");
      return;
    }

    router.push("/login");
  }

  return (
    <Card>
      <CardHeader className="text-center">
        <CardTitle className="text-2xl">Registrace</CardTitle>
        <CardDescription>
          {inviteInfo
            ? `Pozvánka do obce ${inviteInfo.municipalityName}`
            : "Vytvořte si účet v Dalimil.AI"}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {inviteError && (
          <p className="text-destructive mb-4 text-center text-sm">
            {inviteError}
          </p>
        )}

        {inviteInfo && (
          <div className="bg-muted mb-4 rounded-lg p-3 text-center text-sm">
            Obec: <strong>{inviteInfo.municipalityName}</strong>
            <Badge variant="secondary" className="ml-2">
              {ROLE_LABELS[inviteInfo.role] ?? inviteInfo.role}
            </Badge>
          </div>
        )}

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
                    <Input type="password" {...field} />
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
                    <Input type="password" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button
              type="submit"
              className="w-full"
              disabled={form.formState.isSubmitting || !!inviteError}
            >
              {form.formState.isSubmitting
                ? "Registrace..."
                : "Zaregistrovat se"}
            </Button>
          </form>
        </Form>
        <p className="text-muted-foreground mt-4 text-center text-sm">
          Máte účet?{" "}
          <Link href="/login" className="text-primary underline">
            Přihlásit se
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
