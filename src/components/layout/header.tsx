"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/hooks/use-auth";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import {
  Bell,
  LogOut,
  Menu,
  Search,
  Settings as SettingsIcon,
  User,
} from "lucide-react";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ModeToggle } from "@/components/layout/mode-toggle";
import { avatarTone } from "@/components/ui/avatar-tone";

const pageTitles: Record<string, string> = {
  "/dashboard": "dashboard",
  "/inbox": "inbox",
  "/receipts": "receipts",
  "/notifications": "notifications",
  "/contacts": "contacts",
  "/pipelines": "pipelines",
  "/broadcasts": "broadcasts",
  "/automations": "automations",
  "/settings": "settings",
};

function getPageTitleKey(pathname: string): string {
  if (pageTitles[pathname]) return pageTitles[pathname];
  const match = Object.entries(pageTitles).find(([path]) =>
    pathname.startsWith(path),
  );
  return match ? match[1] : "dashboard";
}

interface HeaderProps {
  /** Wired to the shell's drawer state. Used only on mobile — the
   *  hamburger button is hidden on lg+. */
  onOpenSidebar?: () => void;
}

import { useTranslations } from "next-intl";

export function Header({ onOpenSidebar }: HeaderProps) {
  const t = useTranslations("Header");
  const pathname = usePathname();
  const router = useRouter();
  const { profile, signOut } = useAuth();
  const unreadNotifications = useUnreadNotifications();
  const titleKey = getPageTitleKey(pathname);

  const initial =
    profile?.full_name?.charAt(0)?.toUpperCase() ??
    profile?.email?.charAt(0)?.toUpperCase() ??
    "U";
  const avatar = avatarTone(profile?.full_name ?? profile?.email ?? "U");

  const handleSearch = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const query = String(data.get("q") ?? "").trim();
    router.push(
      query ? `/contacts?q=${encodeURIComponent(query)}` : "/contacts",
    );
  };

  return (
    <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-border/70 bg-header px-4 backdrop-blur-xl lg:px-6">
      <div className="flex min-w-0 items-center gap-2.5">
        {/* Hamburger — mobile only. 40×40 hit target, visually tucked into the bar. */}
        <button
          type="button"
          onClick={onOpenSidebar}
          aria-label={t("openMenu")}
          className="flex size-10 items-center justify-center rounded-xl border border-border/60 bg-card/50 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground lg:hidden"
        >
          <Menu className="h-5 w-5" />
        </button>
        <h1 className="truncate font-heading text-lg font-semibold tracking-tight text-foreground sm:text-xl">
          {t(titleKey as string)}
        </h1>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2">
        {/* Global quick search — routes to the contacts directory with the
            query applied. Hidden on the smallest phones where the page's
            own search keeps the header uncluttered. */}
        <form
          role="search"
          onSubmit={handleSearch}
          className="relative hidden md:block"
        >
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="search"
            name="q"
            aria-label={t("searchLabel")}
            placeholder={t("searchPlaceholder")}
            autoComplete="off"
            className="h-9 w-44 rounded-xl border border-border/70 bg-card/60 pr-3 pl-8 text-xs text-foreground transition-[width,border-color,box-shadow] outline-none placeholder:text-muted-foreground/80 hover:border-primary/35 focus:w-56 focus:border-primary focus:ring-3 focus:ring-primary/15 lg:w-56 lg:focus:w-72"
          />
        </form>

        <Link
          href="/notifications"
          aria-label={t("notifications")}
          title={t("notifications")}
          className="relative flex size-10 items-center justify-center rounded-xl border border-border/60 bg-card/50 text-muted-foreground transition-colors hover:border-primary/35 hover:text-foreground"
        >
          <Bell className="size-[18px]" />
          {unreadNotifications > 0 && (
            <span className="absolute top-2 right-2.5 flex size-2.5">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-magenta opacity-60" />
              <span className="relative inline-flex size-2.5 rounded-full bg-magenta ring-2 ring-header" />
            </span>
          )}
        </Link>

        <ModeToggle />

        <DropdownMenu>
        <DropdownMenuTrigger
          className="flex items-center gap-2 rounded-xl border border-transparent p-1 transition-colors hover:border-border/60 hover:bg-secondary/70 focus:border-border/60 focus:bg-secondary/70 focus:outline-none data-popup-open:bg-secondary/70 sm:gap-2.5 sm:pr-3"
          aria-label={t("openAccountMenu")}
        >
          <Avatar className="size-8 ring-2 ring-border/70">
            {profile?.avatar_url ? (
              <AvatarImage
                src={profile.avatar_url}
                alt={profile.full_name ?? t("defaultAvatar")}
              />
            ) : null}
            <AvatarFallback
              className="text-sm font-semibold"
              style={{ backgroundColor: avatar.bg, color: avatar.fg }}
            >
              {initial}
            </AvatarFallback>
          </Avatar>
          <span className="hidden max-w-36 truncate text-sm font-medium text-foreground sm:inline">
            {profile?.full_name ?? t("defaultUser")}
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          sideOffset={8}
          className="min-w-60"
        >
          <div className="px-2 py-1.5">
            <p className="truncate text-sm font-medium text-foreground">
              {profile?.full_name ?? t("defaultUser")}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {profile?.email ?? ""}
            </p>
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            render={
              <Link
                href="/settings?tab=profile"
                className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
              />
            }
          >
            <User className="size-4" />
            {t("menuProfile")}
          </DropdownMenuItem>
          <DropdownMenuItem
            render={
              <Link
                href="/settings?tab=whatsapp"
                className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
              />
            }
          >
            <SettingsIcon className="size-4" />
            {t("menuSettings")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={signOut}
            className="text-destructive focus:bg-destructive/10 focus:text-destructive"
          >
            <LogOut className="size-4" />
            {t("menuSignOut")}
          </DropdownMenuItem>
        </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
