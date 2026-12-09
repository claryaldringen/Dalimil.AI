"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import {
  ChevronsUpDown,
  Folder,
  KeyRound,
  Loader2,
  LogOut,
  Menu,
  MoreHorizontal,
  PenLine,
  Plus,
  Search,
  Terminal,
  Trash2,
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
import type { ChronicleListItem } from "@/application/use-cases/list-chronicles";
import type { NewChronicleDraftItem } from "@/application/use-cases/new-chronicle-draft";
import { useChronicleList } from "./chronicle-list-context";
import { ENTRY_STATUS_LABELS } from "./entry-status";

interface AppSidebarProps {
  userName: string;
  userEmail: string;
}

/** Chronicles shown before "Zobrazit víc". */
const SHOWN_CHRONICLES = 10;

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (
    parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")
  ).toUpperCase();
}

function matches(c: ChronicleListItem, query: string): boolean {
  const q = query.trim().toLocaleLowerCase("cs");
  if (!q) return true;
  return (
    String(c.period ?? c.year).includes(q) ||
    c.municipalityName.toLocaleLowerCase("cs").includes(q)
  );
}

export function AppSidebar({ userName, userEmail }: AppSidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    chronicles,
    municipalities,
    draft,
    refresh,
    sidebarOpen,
    setSidebarOpen,
  } = useChronicleList();
  const [filterOpen, setFilterOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const close = () => setSidebarOpen(false);

  const sorted = useMemo(
    () =>
      [...chronicles].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [chronicles],
  );
  const filtering = filterOpen && query.trim() !== "";
  const found = filtering ? sorted.filter((c) => matches(c, query)) : sorted;
  const shown = filtering || showAll ? found : found.slice(0, SHOWN_CHRONICLES);
  // The new chronicle shows up as soon as the user opens it, like a new
  // chat, and stays until it is created or thrown away.
  const settingUp = pathname === "/new";
  const showDraft = draft !== null || settingUp;
  const empty =
    chronicles.length === 0 && municipalities.length === 0 && !showDraft;

  const deleteChronicle = async (c: ChronicleListItem): Promise<boolean> => {
    const res = await fetch(`/api/chronicle/entries/${c.id}`, {
      method: "DELETE",
    }).catch(() => null);
    if (!res?.ok) return false;
    if (pathname === `/chronicle/${c.id}`) router.push("/");
    await refresh();
    return true;
  };

  const discardDraft = async (): Promise<boolean> => {
    const res = await fetch("/api/setup/draft", { method: "DELETE" }).catch(
      () => null,
    );
    if (!res?.ok) return false;
    if (settingUp) router.push("/");
    await refresh();
    return true;
  };

  return (
    <>
      {/* Backdrop for the mobile drawer */}
      <div
        className={cn(
          "fixed inset-0 z-30 bg-black/30 lg:hidden",
          sidebarOpen ? "block" : "hidden",
        )}
        onClick={close}
        aria-hidden
      />

      <aside
        className={cn(
          "bg-sidebar text-sidebar-foreground border-sidebar-border fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r transition-transform lg:static lg:translate-x-0",
          sidebarOpen ? "translate-x-0" : "-translate-x-full",
        )}
        aria-label="Navigace"
      >
        <div className="flex h-14 shrink-0 items-center justify-between gap-1 px-4">
          <Link
            href="/"
            className="mr-auto font-serif text-lg font-semibold tracking-tight"
            onClick={close}
          >
            Dalimil
          </Link>
          {chronicles.length > 0 && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                setFilterOpen((open) => !open);
                setQuery("");
              }}
              aria-label="Hledat kroniku"
              aria-pressed={filterOpen}
            >
              <Search />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            onClick={close}
            aria-label="Zavřít menu"
          >
            <X />
          </Button>
        </div>

        <div className="px-3 pb-2">
          <Button
            variant="outline"
            className={cn(
              "w-full justify-start gap-2",
              pathname === "/new" ? "bg-sidebar-accent" : "bg-background",
            )}
            asChild
          >
            <Link
              href="/new"
              onClick={close}
              aria-current={pathname === "/new" ? "page" : undefined}
            >
              <Plus />
              Nová kronika
            </Link>
          </Button>
        </div>

        <nav className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
          {empty ? (
            <p className="text-muted-foreground px-2 py-3 text-sm leading-relaxed">
              Kroniky se tu objeví, jakmile s Dalimilem založíte první.
            </p>
          ) : (
            <>
              <h2 className="text-muted-foreground px-2.5 pt-1 pb-1.5 text-xs font-medium">
                Kroniky
              </h2>
              {filterOpen && (
                <div className="px-1 pb-2">
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Rok nebo obec"
                    aria-label="Hledat kroniku"
                    autoFocus
                    className="border-input bg-background focus-visible:ring-ring w-full rounded-md border px-2.5 py-1.5 text-sm outline-none focus-visible:ring-2"
                  />
                </div>
              )}
              {chronicles.length === 0 && !showDraft ? (
                <p className="text-muted-foreground px-2.5 py-2 text-sm">
                  Zatím nemáte žádnou kroniku.
                </p>
              ) : found.length === 0 && !(showDraft && !filtering) ? (
                <p className="text-muted-foreground px-2.5 py-2 text-sm">
                  Žádná kronika neodpovídá.
                </p>
              ) : (
                <ul className="space-y-0.5" aria-label="Kroniky">
                  {showDraft && !filtering && (
                    <DraftRow
                      draft={draft}
                      active={settingUp}
                      onNavigate={close}
                      onDiscard={discardDraft}
                    />
                  )}
                  {shown.map((c) => (
                    <ChronicleRow
                      key={c.id}
                      chronicle={c}
                      active={pathname === `/chronicle/${c.id}`}
                      onNavigate={close}
                      onDelete={() => deleteChronicle(c)}
                    />
                  ))}
                </ul>
              )}
              {!filtering && !showAll && found.length > SHOWN_CHRONICLES && (
                <button
                  type="button"
                  onClick={() => setShowAll(true)}
                  className="text-muted-foreground hover:text-foreground px-2.5 py-1.5 text-sm"
                >
                  Zobrazit víc
                </button>
              )}

              {municipalities.length > 0 && (
                <>
                  <h2 className="text-muted-foreground px-2.5 pt-5 pb-1.5 text-xs font-medium">
                    Obce
                  </h2>
                  <ul className="space-y-0.5" aria-label="Obce">
                    {municipalities.map((m) => {
                      const href = `/municipalities/${m.id}`;
                      const active =
                        pathname === href || pathname.startsWith(`${href}/`);
                      return (
                        <li key={m.id}>
                          <Link
                            href={href}
                            onClick={close}
                            aria-current={active ? "page" : undefined}
                            className={cn(
                              "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors",
                              active
                                ? "bg-sidebar-accent font-medium"
                                : "hover:bg-sidebar-accent/60",
                            )}
                          >
                            <Folder
                              className="text-muted-foreground size-4 shrink-0"
                              aria-hidden
                            />
                            <span className="truncate">{m.name}</span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </>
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
                <span className="min-w-0 flex-1 truncate text-sm font-medium">
                  {userName || userEmail}
                </span>
                <ChevronsUpDown className="text-muted-foreground size-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="w-64">
              <DropdownMenuLabel className="text-muted-foreground truncate">
                {userEmail}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href="/connect" onClick={close}>
                  <Terminal />
                  Claude Code a další nástroje
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/account" onClick={close}>
                  <KeyRound />
                  Změna hesla
                </Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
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

/** "…" on a row of the list: its menu, with "Smazat". */
function RowMenu({ label, onDelete }: { label: string; onDelete: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Možnosti: ${label}`}
          className="hover:bg-sidebar-accent focus-visible:ring-ring text-muted-foreground hover:text-foreground absolute top-1/2 right-1 flex size-7 -translate-y-1/2 items-center justify-center rounded-md outline-none focus-visible:ring-2 lg:opacity-0 lg:group-focus-within:opacity-100 lg:group-hover:opacity-100 lg:data-[state=open]:opacity-100"
        >
          <MoreHorizontal className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem
          onSelect={onDelete}
          className="text-destructive focus:text-destructive"
        >
          <Trash2 />
          Smazat
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Asks in place, within the list, before something is deleted. */
function ConfirmDelete({
  question,
  detail,
  onConfirm,
  onCancel,
}: {
  question: string;
  detail: string;
  /** Resolves to whether it was deleted. */
  onConfirm: () => Promise<boolean>;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <div className="bg-sidebar-accent rounded-md px-2.5 py-2">
      <p className="text-sm font-medium">{question}</p>
      <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
        {detail}
      </p>
      {failed && (
        <p role="alert" className="text-destructive mt-1 text-xs">
          Smazání se nepovedlo. Zkuste to prosím znovu.
        </p>
      )}
      <div className="mt-2 flex gap-1.5">
        <Button
          variant="destructive"
          size="sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const deleted = await onConfirm();
            setBusy(false);
            setFailed(!deleted);
          }}
        >
          {busy && <Loader2 className="animate-spin" />}
          Smazat
        </Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
          Nechat
        </Button>
      </div>
    </div>
  );
}

/** The new chronicle being set up: no name yet, like a new chat. */
function DraftRow({
  draft,
  active,
  onNavigate,
  onDiscard,
}: {
  draft: NewChronicleDraftItem | null;
  active: boolean;
  onNavigate: () => void;
  onDiscard: () => Promise<boolean>;
}) {
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <li>
        <ConfirmDelete
          question="Smazat rozpracovanou kroniku?"
          detail="Smaže se rozhovor o nové kronice. Obec, kterou jste v něm přidali, zůstane."
          onConfirm={onDiscard}
          onCancel={() => setAsking(false)}
        />
      </li>
    );
  }
  return (
    <li className="group relative">
      <Link
        href="/new"
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex items-center gap-3 rounded-md py-2 pr-9 pl-2.5 transition-colors",
          active ? "bg-sidebar-accent" : "hover:bg-sidebar-accent/60",
        )}
      >
        <PenLine
          className={cn(
            "size-4 shrink-0",
            active ? "text-primary" : "text-muted-foreground",
          )}
          aria-hidden
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">
            {draft?.municipalityName ?? "Nová kronika"}
          </span>
          <span className="text-muted-foreground block text-xs">
            Rozpracovaná
          </span>
        </span>
      </Link>
      {draft && (
        <RowMenu label="Nová kronika" onDelete={() => setAsking(true)} />
      )}
    </li>
  );
}

function ChronicleRow({
  chronicle: c,
  active,
  onNavigate,
  onDelete,
}: {
  chronicle: ChronicleListItem;
  active: boolean;
  onNavigate: () => void;
  onDelete: () => Promise<boolean>;
}) {
  const [asking, setAsking] = useState(false);
  const generating = c.generatingStatus === "generating";
  const name = String(c.period ?? c.year);
  if (asking) {
    return (
      <li>
        <ConfirmDelete
          question={`Smazat kroniku ${name}?`}
          detail={`${c.municipalityName}. Smaže se text kroniky i rozhovor s Dalimilem, podklady obce zůstanou.`}
          onConfirm={onDelete}
          onCancel={() => setAsking(false)}
        />
      </li>
    );
  }
  return (
    <li className="group relative">
      <Link
        href={`/chronicle/${c.id}`}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex items-baseline gap-3 rounded-md py-2 pr-9 pl-2.5 transition-colors",
          active ? "bg-sidebar-accent" : "hover:bg-sidebar-accent/60",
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
          <span className="block truncate text-sm">{c.municipalityName}</span>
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
      <RowMenu
        label={`${name}, ${c.municipalityName}`}
        onDelete={() => setAsking(true)}
      />
    </li>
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
