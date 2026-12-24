export type NavSectionId =
  | "overview"
  | "website"
  | "engagement"
  | "customers"
  | "services"
  | "appointments"
  | "marketing"
  | "communications"
  | "sales"
  | "automation"
  | "analytics"
  | "settings";

export interface NavLink {
  readonly label: string;
  readonly href: string;
}

export interface NavSection {
  readonly id: NavSectionId;
  readonly label: string;
  /** Primary section destination. */
  readonly href: string;
  readonly summary: string;
  /** Additional destination links owned or surfaced by this section. */
  readonly links: readonly NavLink[];
}

export const NAV_SECTION_LABELS = [
  "Overview",
  "Website",
  "Engagement",
  "Customers",
  "Services",
  "Appointments",
  "Marketing",
  "Communications",
  "Sales & payments",
  "Automation",
  "Analytics",
  "Settings",
] as const;

export const NAV_SECTIONS: readonly NavSection[] = [
  {
    id: "overview",
    label: "Overview",
    href: "/admin",
    summary: "Today's work, setup readiness, tasks, notifications and help.",
    links: [
      { label: "Account and devices", href: "/account" },
      { label: "Tasks", href: "/admin/tasks" },
      { label: "Setup and readiness", href: "/admin/setup" },
      { label: "Notifications", href: "/notices" },
      { label: "Help center", href: "/admin/help" },
    ],
  },
  {
    id: "website",
    label: "Website",
    href: "/admin/site",
    summary: "Pages, releases, Studio, collections, media, navigation and SEO.",
    links: [
      { label: "CMS collections", href: "/admin/cms" },
      { label: "Studio designs", href: "/admin/studio" },
      { label: "Media library", href: "/admin/media" },
      { label: "Public media", href: "/media" },
      { label: "Navigation menus", href: "/admin/navigation" },
      { label: "SEO metadata", href: "/admin/seo" },
      { label: "Search", href: "/search" },
      { label: "Localization and translations", href: "/admin/localization" },
      { label: "Localized content", href: "/localized" },
      { label: "Brand preview", href: "/brand" },
      { label: "Maintenance status", href: "/maintenance" },
    ],
  },
  {
    id: "engagement",
    label: "Engagement",
    href: "/admin/engagement",
    summary: "Promotions on the site, forms, questionnaires and experiments.",
    links: [
      { label: "Forms", href: "/admin/forms" },
      { label: "Interactive questionnaires", href: "/admin/interactive" },
      { label: "Experiments", href: "/admin/experiments" },
      { label: "Engagement preview page", href: "/engagement" },
    ],
  },
  {
    id: "customers",
    label: "Customers",
    href: "/admin/crm",
    summary: "Contacts, portal links, documents and customer records.",
    links: [
      { label: "Portal links", href: "/admin/portal" },
      { label: "Customer portal", href: "/portal" },
      { label: "Documents and checklists", href: "/admin/documents" },
    ],
  },
  {
    id: "services",
    label: "Services",
    href: "/admin/catalog",
    summary: "Catalog, resources and roster, memberships and the business profile.",
    links: [
      { label: "Public catalog", href: "/catalog" },
      { label: "Resources and roster", href: "/admin/resources" },
      { label: "Memberships", href: "/admin/memberships" },
    ],
  },
  {
    id: "appointments",
    label: "Appointments",
    href: "/admin/bookings",
    summary: "Availability, bookings, queue, waitlist and check-in.",
    links: [
      { label: "Queue", href: "/admin/queue" },
      { label: "Queue display", href: "/queue" },
      { label: "Waitlist", href: "/waitlist" },
      { label: "Self check-in", href: "/check-in" },
      { label: "Staff view", href: "/staff" },
      { label: "Book an appointment", href: "/book" },
    ],
  },
  {
    id: "marketing",
    label: "Marketing",
    href: "/admin/offers",
    summary: "Offers and promotions, funnels, loyalty, referrals and tracking links.",
    links: [
      { label: "Public offers", href: "/offers" },
      { label: "Funnels", href: "/admin/funnels" },
      { label: "Loyalty", href: "/admin/loyalty" },
      { label: "Referrals", href: "/admin/referrals" },
      { label: "Tracking links", href: "/admin/links" },
    ],
  },
  {
    id: "communications",
    label: "Communications",
    href: "/admin/templates",
    summary: "Shared templates, notifications and delivery records.",
    links: [],
  },
  {
    id: "sales",
    label: "Sales & payments",
    href: "/admin/orders",
    summary: "Orders, quotes, payments, invoices and gift cards.",
    links: [
      { label: "Quotes", href: "/admin/quotes" },
      { label: "Payments", href: "/admin/payments" },
      { label: "Invoices", href: "/admin/invoices" },
      { label: "Gift cards", href: "/admin/gift-cards" },
      { label: "Public gift cards", href: "/gift-cards" },
    ],
  },
  {
    id: "automation",
    label: "Automation",
    href: "/admin/jobs",
    summary: "Background jobs, schedules and execution history.",
    links: [],
  },
  {
    id: "analytics",
    label: "Analytics",
    href: "/admin#analytics",
    summary: "Outcomes, exports and consented behavior reporting.",
    links: [],
  },
  {
    id: "settings",
    label: "Settings",
    href: "/admin/business",
    summary: "Business settings, brand, roles, modules, health, recovery and developer tools.",
    links: [
      { label: "Brand management", href: "/admin/brand" },
      { label: "Industry presets", href: "/admin/presets" },
      { label: "Roles and access", href: "/admin/roles" },
      { label: "Modules", href: "/admin/modules" },
      { label: "System health", href: "/admin/health" },
      { label: "Backup and recovery", href: "/admin/backups" },
      { label: "Security alerts", href: "/admin/security" },
      { label: "Developer tools", href: "/admin/developer" },
      { label: "Privacy preferences", href: "/preferences" },
      { label: "Cookie preferences", href: "/cookies" },
    ],
  },
] as const;

function pathOf(href: string): string {
  const index = href.indexOf("#");
  return index >= 0 ? href.slice(0, index) : href;
}

function matchesPath(pathname: string, basePath: string): boolean {
  if (basePath === "/") return pathname === "/";
  return pathname === basePath || pathname.startsWith(`${basePath}/`);
}

function findActiveMatch(pathname: string): { section: NavSection; href: string } | null {
  let exact: { section: NavSection; href: string } | null = null;
  let best: { section: NavSection; href: string; length: number } | null = null;
  for (const section of NAV_SECTIONS) {
    const candidates = [section.href, ...section.links.map((link) => link.href)].filter(
      (href) => !href.includes("#"),
    );
    for (const href of candidates) {
      const basePath = pathOf(href);
      if (!matchesPath(pathname, basePath)) continue;
      if (pathname === basePath) {
        if (!exact) exact = { section, href: basePath };
        continue;
      }
      if (!best || basePath.length > best.length) {
        best = { section, href: basePath, length: basePath.length };
      }
    }
  }
  return exact ?? (best ? { section: best.section, href: best.href } : null);
}

export function findActiveSection(pathname: string): NavSection | null {
  return findActiveMatch(pathname)?.section ?? null;
}

/** Returns the single winning destination for the current path. */
export function findActiveHref(pathname: string): string | null {
  return findActiveMatch(pathname)?.href ?? null;
}

export function isActiveHref(pathname: string, href: string): boolean {
  if (href.includes("#")) return false;
  return findActiveHref(pathname) === pathOf(href);
}

export function isNavSectionId(value: string): value is NavSectionId {
  return NAV_SECTIONS.some((section) => section.id === value);
}
