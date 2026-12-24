"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { AppShell } from "./app-shell";
import { PortalShell } from "./portal-shell";

export function isPortalPath(pathname: string): boolean {
  return pathname === "/portal" || pathname.startsWith("/portal/");
}

export function AppShellRouter({ children }: { readonly children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  if (isPortalPath(pathname)) {
    return <PortalShell>{children}</PortalShell>;
  }
  return <AppShell>{children}</AppShell>;
}
