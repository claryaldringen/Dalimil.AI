"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, KeyRound, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface TokenRow {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}

const MARKETPLACE_COMMAND =
  "claude plugin marketplace add claryaldringen/Dalimil.AI";
const INSTALL_COMMAND = "claude plugin install dalimil@dalimil";

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Zkopírováno");
  } catch {
    toast.error("Nepodařilo se zkopírovat");
  }
}

function Command({ text }: { text: string }) {
  return (
    <div className="bg-muted flex items-start gap-2 rounded-md px-3 py-2">
      <code className="min-w-0 flex-1 font-mono text-sm break-all">{text}</code>
      <Button
        variant="ghost"
        size="icon"
        className="size-7 shrink-0"
        onClick={() => copy(text)}
        aria-label="Zkopírovat příkaz"
      >
        <Copy className="size-3.5" />
      </Button>
    </div>
  );
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("cs-CZ");
}

export function ConnectTools({ appUrl }: { appUrl: string }) {
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [newToken, setNewToken] = useState<string | null>(null);

  const loadTokens = useCallback(async () => {
    try {
      const res = await fetch("/api/tokens");
      if (!res.ok) return;
      const data = await res.json();
      setTokens(data.tokens ?? []);
    } catch {
      toast.error("Tokeny se nepodařilo načíst");
    }
  }, []);

  useEffect(() => {
    loadTokens();
  }, [loadTokens]);

  const createToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await fetch("/api/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim() || "Claude Code" }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Token se nepodařilo vytvořit");
        return;
      }
      setNewToken(data.token);
      setName("");
      await loadTokens();
    } catch {
      toast.error("Token se nepodařilo vytvořit");
    } finally {
      setCreating(false);
    }
  };

  const revokeToken = async (id: string) => {
    try {
      const res = await fetch(`/api/tokens/${id}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw new Error();
      setTokens((list) => list.filter((t) => t.id !== id));
      toast.success("Token je zrušený");
    } catch {
      toast.error("Token se nepodařilo zrušit");
    }
  };

  const mcpUrl = `${appUrl}/api/mcp`;
  const tokenText = newToken ?? "<token>";

  return (
    <div className="space-y-6">
      <p className="text-muted-foreground max-w-prose">
        Na kronice můžete pracovat i z Claude Code nebo jiného nástroje s MCP.
        Práci pak platíte ze svého předplatného a rozhovor se ukládá sem do
        kroniky.
      </p>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <KeyRound className="size-4" />
            Token
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <form
            onSubmit={createToken}
            className="flex flex-wrap items-end gap-3"
          >
            <div className="min-w-56 flex-1 space-y-1.5">
              <Label htmlFor="token-name">Název tokenu</Label>
              <Input
                id="token-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Například pracovní notebook"
                maxLength={60}
              />
            </div>
            <Button type="submit" disabled={creating}>
              {creating && <Loader2 className="animate-spin" />}
              Vytvořit token
            </Button>
          </form>

          {newToken && (
            <div className="border-primary/40 bg-primary/5 space-y-2 rounded-md border p-3">
              <p className="text-sm font-medium">
                Token se zobrazí jen teď. Uložte si ho.
              </p>
              <Command text={newToken} />
            </div>
          )}

          {tokens.length > 0 && (
            <ul className="divide-y rounded-md border">
              {tokens.map((t) => (
                <li
                  key={t.id}
                  className="flex items-center justify-between gap-3 px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">{t.name}</p>
                    <p className="text-muted-foreground text-xs">
                      {t.prefix}… vytvořen {formatDate(t.createdAt)},{" "}
                      {t.lastUsedAt
                        ? `naposledy použit ${formatDate(t.lastUsedAt)}`
                        : "ještě nepoužit"}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => revokeToken(t.id)}
                  >
                    Zrušit
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Claude Code (macOS, Linux)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm">V terminálu spusťte:</p>
          <Command text={MARKETPLACE_COMMAND} />
          <Command text={INSTALL_COMMAND} />
          <Command
            text={`echo '${JSON.stringify({ token: tokenText, url: appUrl })}' | claude plugin configure dalimil@dalimil --values-stdin`}
          />
          <p className="text-muted-foreground text-sm">
            Třetí příkaz uloží do pluginu token a adresu aplikace{" "}
            <code>{appUrl}</code>. Token si nejdřív vytvořte výše – do příkazu
            se doplní sám.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Jiné nástroje a Windows</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm">V Claude Code bez pluginu:</p>
          <Command
            text={`claude mcp add --transport http dalimil ${mcpUrl} --header "Authorization: Bearer ${tokenText}"`}
          />
          <p className="text-muted-foreground text-sm">
            Adresa MCP: <code>{mcpUrl}</code>, hlavička{" "}
            <code>Authorization: Bearer {tokenText}</code>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
