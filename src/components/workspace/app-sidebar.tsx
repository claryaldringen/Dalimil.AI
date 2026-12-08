"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import {
  Building2,
  ChevronsUpDown,
  FolderOpen,
  Loader2,
  LogOut,
  Menu,
  Plus,
  Terminal,
  Users,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useChronicleList } from "./chronicle-list-context";
import { ENTRY_STATUS_LABELS } from "./entry-status";

interface AppSidebarProps {
  userName: string;
  userEmail: string;
  municipalityName: string;
  /**
   * The user is still setting up their municipality with Dalimil: there is
   * nothing to list or create yet. Ends once the first chronicle appears.
   */
  setupMode?: boolean;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (
    parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")
  ).toUpperCase();
}

export function AppSidebar({
  userName,
  userEmail,
  municipalityName,
  setupMode = false,
}: AppSidebarProps) {
  const pathname = usePathname();
  const { chronicles, sidebarOpen, setSidebarOpen } = useChronicleList();
  const inSetup = setupMode && chronicles.length === 0;

  return (
    <>
      {/* Backdrop for the mobile drawer */}
      <div
        className={cn(
          "fixed inset-0 z-30 bg-black/30 lg:hidden",
          sidebarOpen ? "block" : "hidden",
        )}
        onClick={() => setSidebarOpen(false)}
        aria-hidden
      />

      <aside
        className={cn(
          "bg-sidebar text-sidebar-foreground border-sidebar-border fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r transition-transform lg:static lg:translate-x-0",
          sidebarOpen ? "translate-x-0" : "-translate-x-full",
        )}
        aria-label="Kroniky"
      >
        <div className="flex h-14 shrink-0 items-center justify-between px-4">
          <Link
            href="/"
            className="font-serif text-lg font-semibold tracking-tight"
            onClick={() => setSidebarOpen(false)}
          >
            Dalimil
          </Link>
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            onClick={() => setSidebarOpen(false)}
            aria-label="Zavřít menu"
          >
            <X />
          </Button>
        </div>

        {!inSetup && (
          <div className="px-3 pb-2">
            <Button
              variant="outline"
              className={cn(
                "w-full justify-start gap-2",
                pathname === "/chronicle/new"
                  ? "bg-sidebar-accent"
                  : "bg-background",
              )}
              asChild
            >
              <Link
                href="/chronicle/new"
                onClick={() => setSidebarOpen(false)}
                aria-current={
                  pathname === "/chronicle/new" ? "page" : undefined
                }
              >
                <Plus />
                Nová kronika
              </Link>
            </Button>
          </div>
        )}

        <nav className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
          {inSetup ? (
            <p className="text-muted-foreground px-2 py-3 text-sm leading-relaxed">
              Kroniky se tu objeví, jakmile s Dalimilem nastavíte vaši obec.
            </p>
          ) : chronicles.length === 0 ? (
            <p className="text-muted-foreground px-2 py-3 text-sm">
              Zatím nemáte žádnou kroniku.
            </p>
          ) : (
            <ul className="space-y-0.5">
              {chronicles.map((c) => {
                const href = `/chronicle/${c.id}`;
                const active = pathname === href;
                const generating = c.generatingStatus === "generating";
                return (
                  <li key={c.id}>
                    <Link
                      href={href}
                      onClick={() => setSidebarOpen(false)}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex items-baseline gap-3 rounded-md px-2.5 py-2 transition-colors",
                        active
                          ? "bg-sidebar-accent"
                          : "hover:bg-sidebar-accent/60",
                      )}
                    >
                      <span
                        className={cn(
                          "font-serif text-base tabular-nums",
                          active ? "text-primary font-semibold" : "",
                        )}
                      >
                        {c.period ?? c.year}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm">
                          {c.title}
                        </span>
                        <span className="text-muted-foreground flex items-center gap-1 text-xs">
                          {generating ? (
                            <>
                              <Loader2 className="size-3 animate-spin" />
                              Píše se…
                            </>
                          ) : (
                            ENTRY_STATUS_LABELS[c.status]
                          )}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </nav>

        <div className="border-sidebar-border border-t p-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="hover:bg-sidebar-accent focus-visible:ring-ring flex w-full items-center gap-3 rounded-md px-2 py-2 text-left outline-none focus-visible:ring-2"
              >
                <span className="bg-primary text-primary-foreground flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold">
                  {initials(userName || userEmail)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {userName || userEmail}
                  </span>
                  {municipalityName && (
                    <span className="text-muted-foreground block truncate text-xs">
                      {municipalityName}
                    </span>
                  )}
                </span>
                <ChevronsUpDown className="text-muted-foreground size-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="w-64">
              <DropdownMenuLabel className="text-muted-foreground truncate">
                {userEmail}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {!inSetup && (
                <>
                  <DropdownMenuItem asChild>
                    <Link href="/events" onClick={() => setSidebarOpen(false)}>
                      <FolderOpen />
                      Podklady
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link
                      href="/municipality"
                      onClick={() => setSidebarOpen(false)}
                    >
                      <Building2 />
                      Nastavení obce
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link href="/admin" onClick={() => setSidebarOpen(false)}>
                      <Users />
                      Uživatelé
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link href="/connect" onClick={() => setSidebarOpen(false)}>
                      <Terminal />
                      Claude Code a další nástroje
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              <DropdownMenuItem
                onSelect={() => signOut({ callbackUrl: "/login" })}
              >
                <LogOut />
                Odhlásit se
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </aside>
    </>
  );
}

/** Menu button that opens the sidebar drawer on small screens. */
export function SidebarToggle({ className }: { className?: string }) {
  const { setSidebarOpen } = useChronicleList();
  return (
    <Button
      variant="ghost"
      size="icon"
      className={cn("lg:hidden", className)}
      onClick={() => setSidebarOpen(true)}
      aria-label="Otevřít seznam kronik"
    >
      <Menu />
    </Button>
  );
}
