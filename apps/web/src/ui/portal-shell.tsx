"use client";

import {
  CalendarDays,
  CalendarPlus,
  ClipboardList,
  FileText,
  House,
  LayoutDashboard,
  LogIn,
  Menu,
  Moon,
  PackageCheck,
  ReceiptText,
  Share2,
  Sun,
  Ticket,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { buttonVariants } from "./button";
import { cn } from "./cn";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./dialog";
import { IconButton } from "./icon-button";
import { isActivePortalHref, PORTAL_NAV_ITEMS, PORTAL_UTILITY_ITEMS } from "./portal-nav";
import { nextTheme, normalizeTheme, THEME_STORAGE_KEY, type Theme } from "./theme";

const PORTAL_ICONS: Record<string, typeof House> = {
  "/portal": LayoutDashboard,
  "/portal/documents": FileText,
  "/portal/quotes": ClipboardList,
  "/portal/orders": PackageCheck,
  "/portal/invoices": ReceiptText,
  "/portal/memberships": Ticket,
  "/referrals": Share2,
  "/book": CalendarPlus,
  "/": House,
  "/account": UserRound,
  "/sign-in": LogIn,
};

function PortalNavigation({
  pathname,
  ariaLabel,
  onNavigate,
}: {
  readonly pathname: string;
  readonly ariaLabel: string;
  readonly onNavigate?: () => void;
}) {
  return (
    <nav aria-label={ariaLabel}>
      <ul className="m-0 flex list-none flex-wrap items-center gap-1 p-0">
        {PORTAL_NAV_ITEMS.map((item) => {
          const Icon = PORTAL_ICONS[item.href] ?? House;
          const active = isActivePortalHref(pathname, item.href);
          return (
            <li key={item.href} className="m-0">
              <Link
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none",
                  active ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted",
                )}
              >
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export interface PortalShellProps {
  readonly children: ReactNode;
}

export function PortalShell({ children }: PortalShellProps) {
  const pathname = usePathname() ?? "/portal";
  const [mobileOpenPath, setMobileOpenPath] = useState<string | null>(null);
  const mobileOpen = mobileOpenPath === pathname;
  const setMobileOpen = useCallback(
    (open: boolean) => {
      setMobileOpenPath(open ? pathname : null);
    },
    [pathname],
  );
  const [theme, setTheme] = useState<Theme>("light");

  useEffect(() => {
    const root = document.documentElement;
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    } catch {
      stored = null;
    }
    const initial =
      normalizeTheme(stored) ??
      normalizeTheme(root.dataset.theme) ??
      (root.classList.contains("dark") ? "dark" : "light");
    setTheme(initial);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((current) => {
      const next = nextTheme(current);
      const root = document.documentElement;
      root.classList.toggle("dark", next === "dark");
      root.classList.toggle("light", next === "light");
      root.dataset.theme = next;
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Storage can be unavailable in restricted browsing modes; the theme still applies.
      }
      return next;
    });
  }, []);

  const iconLinkClass = buttonVariants({ variant: "ghost", size: "icon" });
  const ThemeIcon = theme === "dark" ? Sun : Moon;

  return (
    <div data-ui-shell="portal" className="flex min-h-dvh flex-col bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only z-50 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        Skip to main content
      </a>
      <header
        data-slot="portal-header"
        className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur-sm"
      >
        <div className="mx-auto w-full max-w-6xl px-4 py-2 sm:px-6">
          <div className="flex items-center gap-2">
            <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
              <DialogTrigger asChild>
                <IconButton label="Open navigation" variant="ghost" className="lg:hidden">
                  <Menu aria-hidden="true" className="size-5" />
                </IconButton>
              </DialogTrigger>
              <DialogContent side="left" className="gap-0 p-0">
                <div className="border-b border-border px-4 py-3 pr-14">
                  <DialogTitle className="text-sm font-semibold">Customer portal</DialogTitle>
                  <DialogDescription className="text-xs text-muted-foreground">
                    Your appointments, documents and billing.
                  </DialogDescription>
                </div>
                <div className="flex-1 space-y-4 overflow-y-auto p-3">
                  <ul className="m-0 grid list-none gap-1 p-0">
                    {PORTAL_NAV_ITEMS.map((item) => {
                      const Icon = PORTAL_ICONS[item.href] ?? House;
                      const active = isActivePortalHref(pathname, item.href);
                      return (
                        <li key={item.href} className="m-0">
                          <Link
                            href={item.href}
                            onClick={() => setMobileOpen(false)}
                            aria-current={active ? "page" : undefined}
                            className={cn(
                              "flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                              active
                                ? "bg-primary text-primary-foreground"
                                : "text-foreground hover:bg-muted",
                            )}
                          >
                            <Icon aria-hidden="true" className="size-4 shrink-0" />
                            {item.label}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                  <div className="border-t border-border pt-3">
                    <ul className="m-0 grid list-none gap-1 p-0 text-sm">
                      {PORTAL_UTILITY_ITEMS.map((item) => {
                        const Icon = PORTAL_ICONS[item.href] ?? House;
                        return (
                          <li key={item.href} className="m-0">
                            <Link
                              href={item.href}
                              onClick={() => setMobileOpen(false)}
                              className="flex min-h-11 items-center gap-2 rounded-lg px-3 text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            >
                              <Icon aria-hidden="true" className="size-4 shrink-0" />
                              {item.label}
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                </div>
              </DialogContent>
            </Dialog>

            <Link
              href="/portal"
              className="flex min-h-11 min-w-0 items-center gap-2.5 rounded-lg px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span
                aria-hidden="true"
                className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-xs font-semibold tracking-tight text-primary-foreground"
              >
                CP
              </span>
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-sm font-semibold">Customer portal</span>
                <span className="block text-xs text-muted-foreground">Private account area</span>
              </span>
            </Link>

            <div className="flex-1" />

            <nav aria-label="Portal utilities" className="flex items-center gap-0.5">
              <Link
                href="/account"
                aria-label="Account and devices"
                title="Account and devices"
                className={cn(iconLinkClass, "hidden sm:inline-flex")}
              >
                <UserRound aria-hidden="true" className="size-4" />
              </Link>
              <Link
                href="/sign-in"
                aria-label="Sign in"
                title="Sign in"
                className={cn(iconLinkClass, "hidden sm:inline-flex")}
              >
                <LogIn aria-hidden="true" className="size-4" />
              </Link>
              <IconButton
                label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
                onClick={toggleTheme}
                variant="ghost"
              >
                <ThemeIcon aria-hidden="true" className="size-4" />
              </IconButton>
            </nav>
          </div>
          <div className="mt-1 hidden border-t border-border pt-1 lg:block">
            <PortalNavigation pathname={pathname} ariaLabel="Primary navigation" />
          </div>
        </div>
        <div className="border-t border-border px-3 py-1 lg:hidden">
          <nav aria-label="Portal quick links" className="flex items-center gap-2 overflow-x-auto">
            <Link
              href="/portal"
              aria-current={pathname === "/portal" ? "page" : undefined}
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <LayoutDashboard aria-hidden="true" className="size-4" />
              Overview
            </Link>
            <Link
              href="/portal/documents"
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <FileText aria-hidden="true" className="size-4" />
              Documents
            </Link>
            <Link
              href="/portal/quotes"
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <ClipboardList aria-hidden="true" className="size-4" />
              Quotes
            </Link>
            <Link
              href="/portal/invoices"
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <ReceiptText aria-hidden="true" className="size-4" />
              Invoices
            </Link>
            <Link
              href="/portal/orders"
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <PackageCheck aria-hidden="true" className="size-4" />
              Orders
            </Link>
            <Link
              href="/portal/memberships"
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Ticket aria-hidden="true" className="size-4" />
              Memberships
            </Link>
            <Link
              href="/book"
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <CalendarDays aria-hidden="true" className="size-4" />
              Book
            </Link>
          </nav>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
        <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</div>
      </main>

      <footer className="border-t border-border bg-surface">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm text-muted-foreground sm:px-6 lg:px-8">
          <span>Customer portal</span>
          <Link
            href="/"
            className="inline-flex min-h-11 items-center text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Home
          </Link>
          <Link
            href="/book"
            className="inline-flex min-h-11 items-center text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Book appointment
          </Link>
          <Link
            href="/account"
            className="inline-flex min-h-11 items-center text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Account and devices
          </Link>
        </div>
      </footer>
    </div>
  );
}
