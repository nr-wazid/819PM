export interface PortalNavItem {
  readonly label: string;
  readonly href: string;
}

export const PORTAL_NAV_ITEMS: readonly PortalNavItem[] = [
  { label: "Overview", href: "/portal" },
  { label: "Documents", href: "/portal/documents" },
  { label: "Quotes", href: "/portal/quotes" },
  { label: "Orders", href: "/portal/orders" },
  { label: "Invoices", href: "/portal/invoices" },
  { label: "Memberships", href: "/portal/memberships" },
  { label: "Referrals", href: "/referrals" },
  { label: "Book appointment", href: "/book" },
  { label: "Help", href: "/portal/help" },
];

export const PORTAL_UTILITY_ITEMS: readonly PortalNavItem[] = [
  { label: "Home", href: "/" },
  { label: "Account and devices", href: "/account" },
  { label: "Sign in", href: "/sign-in" },
];

export function isActivePortalHref(pathname: string, href: string): boolean {
  if (href === "/portal") return pathname === "/portal" || pathname === "/portal/";
  if (href.startsWith("/portal/")) return pathname === href || pathname.startsWith(`${href}/`);
  return pathname === href || pathname.startsWith(`${href}/`);
}
