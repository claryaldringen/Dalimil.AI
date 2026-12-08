"use client";

import { useState, useEffect, useSyncExternalStore } from "react";
import { signIn, getProviders } from "next-auth/react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { loginSchema, type LoginInput } from "@/application/validators";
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
import { inviteTokenOf, safeCallbackUrl } from "@/lib/sign-in-redirect";

const noSubscription = () => () => {};

/** Where to go after signing in (?callbackUrl=, within the app only). */
function useCallbackUrl(): string {
  const search = useSyncExternalStore(
    noSubscription,
    () => window.location.search,
    () => "",
  );
  return safeCallbackUrl(new URLSearchParams(search).get("callbackUrl"));
}

const PROVIDER_LABELS: Record<string, string> = {
  google: "Přihlásit se přes Google",
  bankid: "Přihlásit se přes BankID",
  eidentita: "Přihlásit se přes eIdentitu",
};

export default function LoginPage() {
  const router = useRouter();
  const callbackUrl = useCallbackUrl();
  const invite = inviteTokenOf(callbackUrl);
  const [error, setError] = useState<string | null>(null);
  const [oauthProviders, setOauthProviders] = useState<
    { id: string; name: string }[]
  >([]);

  const form = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  useEffect(() => {
    void getProviders().then((providers) => {
      if (!providers) return;
      setOauthProviders(
        Object.values(providers).filter((p) => p.id !== "credentials"),
      );
    });
  }, []);

  async function onSubmit(data: LoginInput) {
    setError(null);
    const result = await signIn("credentials", {
      email: data.email,
      password: data.password,
      redirect: false,
    });

    if (result?.error) {
      setError("Nesprávný email nebo heslo");
    } else {
      router.push(callbackUrl);
    }
  }

  return (
    <Card>
      <CardHeader className="text-center">
        <CardTitle className="text-2xl">Dalimil.AI</CardTitle>
        <CardDescription>
          {invite
            ? "Přihlaste se a přijměte pozvánku do obce. Nemáte účet? Založte si ho s pozvánkou dole."
            : "Přihlaste se do obecní kroniky"}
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
                    <PasswordInput autoComplete="current-password" {...field} />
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
              {form.formState.isSubmitting ? "Přihlašování..." : "Přihlásit se"}
            </Button>
          </form>
        </Form>

        {oauthProviders.length > 0 && (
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
                  onClick={() => signIn(provider.id, { callbackUrl })}
                >
                  {PROVIDER_LABELS[provider.id] ??
                    `Přihlásit se přes ${provider.name}`}
                </Button>
              ))}
            </div>
          </>
        )}

        <p className="text-muted-foreground mt-4 text-center text-sm">
          Nemáte účet?{" "}
          <Link
            href={invite ? `/register?invite=${invite}` : "/register"}
            className="text-primary underline"
          >
            Registrace
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
