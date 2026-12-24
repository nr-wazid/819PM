import type { SearchScope } from "./search-url";

export interface PendingShellSearch {
  readonly query: string;
  readonly locale: string;
  readonly scope: SearchScope;
}

type ShellSearchListener = (value: PendingShellSearch) => void;

let pendingSearch: PendingShellSearch | null = null;
const listeners = new Set<ShellSearchListener>();

/**
 * Hands one shell-submitted query to /search without putting a staff/portal term in the URL.
 * If /search is already mounted, the listener receives it immediately and pending is cleared
 * so a repeated same-URL submission triggers a fresh search and never lingers for later mounts.
 */
export function setPendingShellSearch(value: PendingShellSearch): void {
  if (listeners.size > 0) {
    pendingSearch = null;
    for (const listener of [...listeners]) listener(value);
    return;
  }
  pendingSearch = value;
}

export function subscribeShellSearch(listener: ShellSearchListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function takePendingShellSearch(): PendingShellSearch | null {
  const current = pendingSearch;
  pendingSearch = null;
  return current;
}

export function shellSearchScope(pathname: string, currentScope?: string | null): SearchScope {
  if (pathname === "/portal" || pathname.startsWith("/portal/")) return "portal";
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return "staff";
  if (pathname === "/account" || pathname.startsWith("/account/")) return "staff";
  if (pathname === "/search") {
    if (currentScope === "staff" || currentScope === "portal") return currentScope;
    return "public";
  }
  return "public";
}
