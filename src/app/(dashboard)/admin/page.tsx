"use client";

import { useEffect, useState, useCallback } from "react";
import { toast } from "sonner";
import { Header } from "@/components/layout/header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Trash2,
  Users,
  ShieldAlert,
  KeyRound,
  Link2,
  Copy,
  Plus,
} from "lucide-react";

type Role = "reader" | "chronicler" | "mayor";

interface UserItem {
  id: string;
  name: string | null;
  email: string;
  role: Role;
}

interface InviteItem {
  id: string;
  role: Role;
  token: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

const ROLE_LABELS: Record<Role, string> = {
  reader: "Čtenář",
  chronicler: "Kronikář",
  mayor: "Starosta",
};

const ROLE_VARIANTS: Record<Role, "default" | "secondary" | "outline"> = {
  reader: "outline",
  chronicler: "secondary",
  mayor: "default",
};

export default function AdminPage() {
  const [users, setUsers] = useState<UserItem[]>([]);
  const [invites, setInvites] = useState<InviteItem[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [changingRole, setChangingRole] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [resettingPassword, setResettingPassword] = useState<string | null>(
    null,
  );
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [inviteRole, setInviteRole] = useState<Role>("reader");

  const fetchUsers = useCallback(async () => {
    try {
      const res = await fetch("/api/users");
      if (res.status === 403) {
        setForbidden(true);
        setLoading(false);
        return;
      }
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

  async function handleRoleChange(userId: string, newRole: Role) {
    setChangingRole(userId);
    try {
      const res = await fetch(`/api/users/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: newRole }),
      });
      if (res.ok) {
        setUsers((prev) =>
          prev.map((u) => (u.id === userId ? { ...u, role: newRole } : u)),
        );
        toast.success("Role změněna");
      } else {
        toast.error("Nepodařilo se změnit roli");
      }
    } finally {
      setChangingRole(null);
    }
  }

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
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: inviteRole }),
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

  if (forbidden) {
    return (
      <div>
        <Header
          title="Správa"
          description="Správa uživatelů a nastavení systému"
        />
        <div className="p-6">
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12 text-center">
              <ShieldAlert className="text-muted-foreground mb-4 h-12 w-12" />
              <p className="text-lg font-medium">
                Tato stránka je přístupná pouze starostovi.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    );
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
                  <Skeleton className="h-9 w-28" />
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
                      <div className="flex items-center gap-2">
                        <span className="truncate font-medium">
                          {user.name || "Bez jména"}
                        </span>
                        <Badge variant={ROLE_VARIANTS[user.role]}>
                          {ROLE_LABELS[user.role]}
                        </Badge>
                      </div>
                      <p className="text-muted-foreground truncate text-sm">
                        {user.email}
                      </p>
                    </div>

                    {/* Middle: role select */}
                    <Select
                      value={user.role}
                      onValueChange={(value: string) =>
                        handleRoleChange(user.id, value as Role)
                      }
                      disabled={isCurrentUser || changingRole === user.id}
                    >
                      <SelectTrigger className="w-32">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="reader">
                          {ROLE_LABELS.reader}
                        </SelectItem>
                        <SelectItem value="chronicler">
                          {ROLE_LABELS.chronicler}
                        </SelectItem>
                        <SelectItem value="mayor">
                          {ROLE_LABELS.mayor}
                        </SelectItem>
                      </SelectContent>
                    </Select>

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
            <div className="flex items-center gap-3">
              <Select
                value={inviteRole}
                onValueChange={(v) => setInviteRole(v as Role)}
              >
                <SelectTrigger className="w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="reader">{ROLE_LABELS.reader}</SelectItem>
                  <SelectItem value="chronicler">
                    {ROLE_LABELS.chronicler}
                  </SelectItem>
                </SelectContent>
              </Select>
              <Button onClick={handleCreateInvite} disabled={creatingInvite}>
                <Plus className="mr-2 h-4 w-4" />
                {creatingInvite ? "Vytvářím..." : "Vytvořit pozvánku"}
              </Button>
            </div>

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
                      <Badge variant={ROLE_VARIANTS[invite.role]}>
                        {ROLE_LABELS[invite.role]}
                      </Badge>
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
