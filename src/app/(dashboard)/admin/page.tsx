"use client";

import { useEffect, useState, useCallback } from "react";
import { toast } from "sonner";
import { Header } from "@/components/layout/header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Trash2, Users, KeyRound, Link2, Copy, Plus } from "lucide-react";

interface UserItem {
  id: string;
  name: string | null;
  email: string;
}

interface InviteItem {
  id: string;
  token: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export default function AdminPage() {
  const [users, setUsers] = useState<UserItem[]>([]);
  const [invites, setInvites] = useState<InviteItem[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [resettingPassword, setResettingPassword] = useState<string | null>(
    null,
  );
  const [creatingInvite, setCreatingInvite] = useState(false);

  const fetchUsers = useCallback(async () => {
    try {
      const res = await fetch("/api/users");
      if (!res.ok) throw new Error("Failed to fetch users");
      const data = (await res.json()) as { users: UserItem[] };
      setUsers(data.users);
    } catch {
      // Error is handled by empty users list
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchInvites = useCallback(async () => {
    try {
      const res = await fetch("/api/invites");
      if (res.ok) {
        const data = (await res.json()) as { invites: InviteItem[] };
        setInvites(data.invites);
      }
    } catch {
      // Silently fail
    }
  }, []);

  const fetchSession = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/session");
      if (res.ok) {
        const session = await res.json();
        if (session?.user?.id) {
          setCurrentUserId(session.user.id);
        }
      }
    } catch {
      // Session fetch failed silently
    }
  }, []);

  useEffect(() => {
    void fetchSession();
    void fetchUsers();
    void fetchInvites();
  }, [fetchSession, fetchUsers, fetchInvites]);

  async function handleDelete(userId: string, userName: string | null) {
    const displayName = userName || "Bez jména";
    const confirmed = window.confirm(
      `Opravdu chcete odebrat uživatele "${displayName}"?`,
    );
    if (!confirmed) return;

    setDeleting(userId);
    try {
      const res = await fetch(`/api/users/${userId}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setUsers((prev) => prev.filter((u) => u.id !== userId));
        toast.success("Uživatel odebrán");
      } else {
        toast.error("Nepodařilo se odebrat uživatele");
      }
    } finally {
      setDeleting(null);
    }
  }

  async function handleResetPassword(userId: string) {
    if (
      !window.confirm("Opravdu chcete resetovat heslo? Bude vygenerováno nové.")
    )
      return;

    setResettingPassword(userId);
    try {
      const res = await fetch(`/api/users/${userId}/reset-password`, {
        method: "POST",
      });
      if (res.ok) {
        const data = await res.json();
        toast.success(`Nové heslo: ${data.tempPassword}`, {
          duration: 30000,
          description: "Zapamatujte si nebo zapište toto heslo.",
        });
      } else {
        toast.error("Nepodařilo se resetovat heslo");
      }
    } finally {
      setResettingPassword(null);
    }
  }

  async function handleCreateInvite() {
    setCreatingInvite(true);
    try {
      const res = await fetch("/api/invites", {
        method: "POST",
      });
      if (res.ok) {
        const data = (await res.json()) as { invite: InviteItem };
        setInvites((prev) => [data.invite, ...prev]);
        const url = `${window.location.origin}/register?invite=${data.invite.token}`;
        await navigator.clipboard.writeText(url);
        toast.success("Pozvánka vytvořena a odkaz zkopírován do schránky", {
          duration: 5000,
        });
      } else {
        toast.error("Nepodařilo se vytvořit pozvánku");
      }
    } finally {
      setCreatingInvite(false);
    }
  }

  function copyInviteLink(token: string) {
    const url = `${window.location.origin}/register?invite=${token}`;
    void navigator.clipboard.writeText(url);
    toast.success("Odkaz zkopírován do schránky");
  }

  async function handleDeleteInvite(invite: InviteItem) {
    try {
      const res = await fetch(`/api/invites/${invite.token}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setInvites((prev) => prev.filter((i) => i.id !== invite.id));
        toast.success("Pozvánka odebrána");
      } else {
        toast.error("Nepodařilo se odebrat pozvánku");
      }
    } catch {
      toast.error("Nepodařilo se odebrat pozvánku");
    }
  }

  return (
    <div>
      <Header
        title="Správa"
        description="Správa uživatelů a nastavení systému"
      />
      <div className="space-y-6 p-6">
        {/* Stats */}
        <div className="text-muted-foreground flex items-center gap-2 text-sm">
          <Users className="h-4 w-4" />
          <span>
            {loading ? (
              <Skeleton className="inline-block h-4 w-8" />
            ) : (
              `Celkem uživatelů: ${users.length}`
            )}
          </span>
        </div>

        {/* User list */}
        <div className="space-y-3">
          {loading ? (
            Array.from({ length: 3 }).map((_, i) => (
              <Card key={i}>
                <CardContent className="flex items-center gap-4">
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-32" />
                    <Skeleton className="h-3 w-48" />
                  </div>
                  <Skeleton className="h-9 w-9" />
                  <Skeleton className="h-9 w-9" />
                </CardContent>
              </Card>
            ))
          ) : users.length === 0 ? (
            <Card>
              <CardContent>
                <p className="text-muted-foreground">
                  Žádní uživatelé nenalezeni.
                </p>
              </CardContent>
            </Card>
          ) : (
            users.map((user) => {
              const isCurrentUser = user.id === currentUserId;

              return (
                <Card key={user.id}>
                  <CardContent className="flex items-center gap-4">
                    {/* Left: name and email */}
                    <div className="min-w-0 flex-1">
                      <span className="truncate font-medium">
                        {user.name || "Bez jména"}
                      </span>
                      <p className="text-muted-foreground truncate text-sm">
                        {user.email}
                      </p>
                    </div>

                    {/* Right: actions */}
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleResetPassword(user.id)}
                      disabled={isCurrentUser || resettingPassword === user.id}
                      title="Resetovat heslo"
                    >
                      <KeyRound className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleDelete(user.id, user.name)}
                      disabled={isCurrentUser || deleting === user.id}
                      title="Odebrat"
                    >
                      <Trash2 className="text-destructive h-4 w-4" />
                    </Button>
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>

        {/* Invite section */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Link2 className="h-5 w-5" />
              Pozvánky
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button onClick={handleCreateInvite} disabled={creatingInvite}>
              <Plus className="mr-2 h-4 w-4" />
              {creatingInvite ? "Vytvářím..." : "Vytvořit pozvánku"}
            </Button>

            {invites.length > 0 && (
              <div className="space-y-2">
                {invites.map((invite) => {
                  const expired = new Date(invite.expiresAt) < new Date();
                  const used = !!invite.usedAt;

                  return (
                    <div
                      key={invite.id}
                      className="flex items-center gap-3 rounded-lg border p-3 text-sm"
                    >
                      <span className="text-muted-foreground flex-1 truncate font-mono text-xs">
                        {invite.token.slice(0, 8)}...
                      </span>
                      {used ? (
                        <Badge variant="outline" className="text-green-600">
                          Použita
                        </Badge>
                      ) : expired ? (
                        <Badge variant="outline" className="text-red-500">
                          Vypršela
                        </Badge>
                      ) : (
                        <>
                          <span className="text-muted-foreground text-xs">
                            do{" "}
                            {new Date(invite.expiresAt).toLocaleDateString(
                              "cs-CZ",
                            )}
                          </span>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => copyInviteLink(invite.token)}
                            title="Kopírovat odkaz"
                          >
                            <Copy className="h-4 w-4" />
                          </Button>
                        </>
                      )}
                      {!used && (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleDeleteInvite(invite)}
                          title="Odebrat"
                        >
                          <Trash2 className="text-destructive h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
