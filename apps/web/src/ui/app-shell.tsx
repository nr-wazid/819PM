"use client";

import { Bell, CircleQuestionMark, Menu, Moon, Search, Sun, UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useState } from "react";
import { Button, buttonVariants } from "./button";
import { cn } from "./cn";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./dialog";
import { IconButton } from "./icon-button";
import { Input } from "./input";
import { findActiveSection, isActiveHref, NAV_SECTIONS } from "./nav";
import { SECTION_ICONS } from "./nav-icons";
import { setPendingShellSearch, shellSearchScope } from "./search-handoff";
import { nextTheme, normalizeTheme, THEME_STORAGE_KEY, type Theme } from "./theme";

interface NavigationTreeProps {
  readonly pathname: string;
  readonly ariaLabel: string;
  readonly touch?: boolean;
  readonly onNavigate?: () => void;
}

function NavigationTree({ pathname, ariaLabel, touch = false, onNavigate }: NavigationTreeProps) {
  const idPrefix = useId();
  const activeSection = findActiveSection(pathname);

  return (
    <nav aria-label={ariaLabel} className="space-y-3">
      {NAV_SECTIONS.map((section) => {
        const Icon = SECTION_ICONS[section.id];
        const active = activeSection?.id === section.id;
        const headingId = `${idPrefix}-${section.id}`;
        return (
          <section
            key={section.id}
            aria-labelledby={headingId}
            data-nav-section={section.id}
            data-active={active ? "true" : undefined}
          >
            <Link
              href={section.href}
              onClick={onNavigate}
              aria-current={isActiveHref(pathname, section.href) ? "page" : undefined}
              className={cn(
                "flex items-center gap-2 rounded-lg px-2 text-sm font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none",
                touch ? "min-h-11 py-2" : "min-h-9 py-1.5",
                active
                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                  : "text-sidebar-foreground hover:bg-sidebar-accent/70",
              )}
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              <span id={headingId} className="truncate">
                {section.label}
              </span>
            </Link>
            {section.links.length > 0 ? (
              <ul className="m-0 ml-4 mt-1 list-none space-y-0.5 border-l border-sidebar-border p-0 pl-2">
                {section.links.map((link) => {
                  const linkActive = isActiveHref(pathname, link.href);
                  return (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        onClick={onNavigate}
                        aria-current={linkActive ? "page" : undefined}
                        className={cn(
                          "flex items-center rounded-md px-2 text-[13px] leading-snug transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none",
                          touch ? "min-h-11 py-2" : "min-h-8 py-1.5",
                          linkActive
                            ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                            : "text-muted-foreground hover:bg-sidebar-accent/70 hover:text-sidebar-foreground",
                        )}
                      >
                        <span className="truncate">{link.label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </section>
        );
      })}
    </nav>
  );
}

function BrandLink({ onNavigate }: { readonly onNavigate?: () => void }) {
  return (
    <Link
      href="/"
      onClick={onNavigate}
      className="flex min-w-0 items-center gap-2.5 rounded-lg text-sidebar-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <span
        aria-hidden="true"
        className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-xs font-semibold tracking-tight text-primary-foreground"
      >
        SB
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block truncate text-sm font-semibold">Service Business Platform</span>
        <span className="block text-xs text-muted-foreground">Operations</span>
      </span>
    </Link>
  );
}

export interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const activeSection = findActiveSection(pathname);
  const fallbackSearchScope = shellSearchScope(pathname);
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

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>, closeDrawer: boolean): void {
    const scope =
      pathname === "/search" && typeof window !== "undefined"
        ? shellSearchScope(pathname, new URLSearchParams(window.location.search).get("scope"))
        : shellSearchScope(pathname);
    if (scope === "public") {
      // Public shell searches keep the shareable GET /search?q= behavior.
      return;
    }
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const query = String(formData.get("q") ?? "").trim();
    if (query.length > 0) {
      setPendingShellSearch({ query, locale: "en", scope });
    }
    if (closeDrawer) setMobileOpen(false);
    const target = `/search?scope=${scope}`;
    if (pathname === "/search") {
      if (typeof window !== "undefined") {
        window.history.replaceState(null, "", target);
      }
      return;
    }
    router.push(target);
  }

  const iconLinkClass = buttonVariants({ variant: "ghost", size: "icon" });
  const ThemeIcon = theme === "dark" ? Sun : Moon;

  return (
    <div data-ui-shell="operational" className="flex min-h-dvh bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only z-50 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        Skip to main content
      </a>

      <aside
        data-slot="sidebar"
        className="sticky top-0 hidden h-dvh w-[17rem] shrink-0 flex-col border-r border-sidebar-border bg-sidebar lg:flex"
      >
        <div className="flex h-14 shrink-0 items-center border-b border-sidebar-border px-4">
          <BrandLink />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <NavigationTree pathname={pathname} ariaLabel="Primary navigation" />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header
          data-slot="header"
          className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background/95 px-3 backdrop-blur-sm sm:px-4"
        >
          <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
            <DialogTrigger asChild>
              <IconButton label="Open navigation" variant="ghost" className="lg:hidden">
                <Menu aria-hidden="true" className="size-5" />
              </IconButton>
            </DialogTrigger>
            <DialogContent side="left" className="gap-0 p-0">
              <div className="border-b border-border px-4 py-3 pr-14">
                <DialogTitle className="text-sm font-semibold">Navigation</DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground">
                  Workspace sections, search and account links.
                </DialogDescription>
              </div>
              <div className="flex-1 space-y-4 overflow-y-auto p-3">
                <search aria-label="Search workspace and website" className="m-0 block">
                  <form
                    action="/search"
                    method="get"
                    className="m-0 flex items-center gap-2"
                    onSubmit={(event) => handleSearchSubmit(event, true)}
                  >
                    {fallbackSearchScope === "staff" ? (
                      <input type="hidden" name="scope" value="staff" />
                    ) : null}
                    <Input
                      name="q"
                      type="search"
                      aria-label="Search workspace and website"
                      placeholder={
                        fallbackSearchScope === "staff" ? "Search staff workspace" : "Search"
                      }
                      autoComplete="off"
                    />
                    <Button type="submit" variant="outline" className="shrink-0">
                      Search
                    </Button>
                  </form>
                </search>
                <NavigationTree
                  pathname={pathname}
                  ariaLabel="Mobile navigation"
                  touch
                  onNavigate={() => setMobileOpen(false)}
                />
                <div className="border-t border-border pt-3">
                  <ul className="m-0 grid list-none gap-1 p-0 text-sm">
                    {[
                      { label: "Account and devices", href: "/account" },
                      { label: "Help center", href: "/admin/help" },
                      { label: "Notifications", href: "/notices" },
                      { label: "Sign in", href: "/sign-in" },
                    ].map((item) => (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          onClick={() => setMobileOpen(false)}
                          className="flex min-h-11 items-center rounded-lg px-2 text-sidebar-foreground hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                        >
                          {item.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          <Link
            href="/"
            className="flex min-w-0 items-center gap-2 rounded-lg lg:hidden"
            aria-label="Service Business Platform home"
          >
            <span
              aria-hidden="true"
              className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-xs font-semibold text-primary-foreground"
            >
              SB
            </span>
            <span className="truncate text-sm font-semibold text-foreground">
              Service Business Platform
            </span>
          </Link>

          <p className="hidden min-w-0 flex-1 truncate text-sm font-medium text-muted-foreground lg:block">
            {activeSection?.label ?? "Home"}
          </p>
          <div className="flex-1 lg:hidden" />

          <search aria-label="Search workspace and website" className="hidden md:block">
            <form
              action="/search"
              method="get"
              className="m-0 flex items-center gap-1.5"
              onSubmit={(event) => handleSearchSubmit(event, false)}
            >
              {fallbackSearchScope === "staff" ? (
                <input type="hidden" name="scope" value="staff" />
              ) : null}
              <Input
                name="q"
                type="search"
                aria-label="Search workspace and website"
                placeholder={fallbackSearchScope === "staff" ? "Search staff workspace" : "Search"}
                autoComplete="off"
                className="h-11 w-36 lg:w-52"
              />
              <IconButton label="Search" type="submit" variant="outline">
                <Search aria-hidden="true" className="size-4" />
              </IconButton>
            </form>
          </search>

          <nav aria-label="Workspace utilities" className="flex items-center gap-0.5">
            <Link
              href="/search"
              aria-label="Search"
              title="Search"
              className={cn(iconLinkClass, "md:hidden")}
            >
              <Search aria-hidden="true" className="size-4" />
            </Link>
            <Link
              href="/admin/help"
              aria-label="Help center"
              title="Help center"
              className={cn(iconLinkClass, "hidden md:inline-flex")}
            >
              <CircleQuestionMark aria-hidden="true" className="size-4" />
            </Link>
            <Link
              href="/notices"
              aria-label="Notifications"
              title="Notifications"
              className={cn(iconLinkClass, "hidden md:inline-flex")}
            >
              <Bell aria-hidden="true" className="size-4" />
            </Link>
            <Link
              href="/account"
              aria-label="Account and devices"
              title="Account and devices"
              className={cn(iconLinkClass, "hidden md:inline-flex")}
            >
              <UserRound aria-hidden="true" className="size-4" />
            </Link>
            <IconButton
              label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              onClick={toggleTheme}
              variant="ghost"
            >
              <ThemeIcon aria-hidden="true" className="size-4" />
            </IconButton>
          </nav>
        </header>

        <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
          <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
