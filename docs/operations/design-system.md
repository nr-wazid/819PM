# Operational design system (UI.1 foundation)

The shared operational UI kit lives in `apps/web/src/ui/` and is backed by Tailwind CSS 4, semantic CSS variables in `apps/web/app/globals.css`, Radix primitives, and Lucide icons. It was introduced by UI.1 (`docs/operations/ui.md`). Public pages will keep their own published brand tokens from M44; operational tokens are not brand tokens and do not alias `--brand-*` values.

## Typography and layout

- Operational typography uses `next/font/google` with `Instrument Sans` (interface) and `IBM Plex Mono` (figures, timestamps, identifiers) exposed as `--font-operational-sans` / `--font-operational-mono` and mapped to Tailwind `font-sans` / `font-mono`. Fallbacks are declared in `globals.css`.
- The root layout renders `AppShellRouter`: staff pages use `AppShell` with a 17 rem (272 px) left sidebar at `lg` and wider, a sticky header with workspace search, help, alerts, account, and theme toggle, and a mobile left drawer built on Radix Dialog (modal Radix dialog hides background content with `aria-hidden`, traps focus, closes on Escape and returns focus to the trigger; `aria-label="Open navigation"`). `/portal` and `/portal/*` use `PortalShell` with private customer navigation and no staff sections. A skip link precedes both shells. Main content uses a readable `max-w-5xl` column with responsive padding.
- Mobile navigation rows use `min-h-11` (44 px) touch targets; desktop sidebar rows are compact (`min-h-9` section links, `min-h-8` destinations).

## Semantic tokens

All operational values are defined once with CSS `light-dark()` pairs in `:root` of `apps/web/app/globals.css`; `color-scheme: light dark` follows the OS by default, while `:root[data-theme="light"]` / `:root.light` and `:root[data-theme="dark"]` / `:root.dark` override it. Theme choice is read from `localStorage["sbp-ui-theme"]` by `THEME_INIT_SCRIPT` and can be changed from the header toggle.

| Role | Light | Dark |
| --- | --- | --- |
| Canvas / background | `#F3F5F2` | `#0D1311` |
| Foreground text | `#13201A` | `#EBF2EE` |
| Surface | `#FFFFFF` | `#141C18` |
| Muted surface / muted text | `#E7EDE8` / `#475A50` | `#1E2923` / `#A8B8AE` |
| Primary / primary text | `#0F5E4E` / `#FFFFFF` | `#72D6C4` / `#05231D` |
| Destructive / subtle | `#A32626` / `#FBEAEA` | `#F08A8A` / `#351717` |
| Success / subtle | `#166534` / `#E4F5E9` | `#5ED18C` / `#12301F` |
| Warning / subtle | `#7A4B00` / `#FDF2D8` | `#E7B45A` / `#33260D` |
| Info / subtle | `#1D4E89` / `#E6EFFA` | `#8DBBFF` / `#172B46` |
| Border / input / ring | `#D2DBD4` / `#7A8C81` / `#0B6B57` | `#2A3830` / `#6A7F72` / `#7BE0CF` |
| Sidebar / accent | `#EBF0EC` / `#D7E6DD` | `#101815` / `#1E2C25` |

Contrast checks are enforced by `scripts/ui1-verify.ts` for 26 text and UI pairs per theme (text ≥ 4.5:1, control boundary/focus ring ≥ 3:1). UI.1 evidence records the measured ratios. The visual direction is an original "ink and ledger" operational palette (deep petrol primary, graphite-sage neutrals, amber warning); no fixed brand palette or restricted component kit (for example Aceternity Pro) was copied.

## Shared kit

`apps/web/src/ui/index.ts` re-exports:

- `cn`, `Button` (variants default/secondary/outline/ghost/destructive/link, sizes default/sm/lg/icon), `IconButton` (required accessible label), `LinkButton`.
- Form primitives: `Input`, `Textarea`, Radix `Select` (`Select`, `SelectTrigger`, `SelectContent`, `SelectItem`, `SelectGroup`, `SelectLabel`, `SelectSeparator`, `SelectValue`), and `Field` with label/hint inline-error ids (`aria-describedby`, `aria-invalid`, `role="alert"`, required marker, optional label).
- Layout and data: `Card` family, `PageHeader`, `Table` family (scroll-contained table with caption support), `Badge`, `Alert`, `EmptyState`, `Stat`, `Skeleton`, `SectionDirectory`.
- Feedback and overlays: Radix `Dialog` family (overlay/content/title/description/close, center or left side sheet), Radix `Tabs` family, `StatusMessage` and `Toast` with `aria-live` (`assertive` for warning/error, `polite` otherwise).
- Shell: `AppShell`, `AppShellRouter`, `PortalShell`, `PORTAL_NAV_ITEMS` (includes customer `Help` → `/portal/help`), `PORTAL_UTILITY_ITEMS`, `isActivePortalHref`, plus `NAV_SECTIONS`, `NAV_SECTION_LABELS`, `findActiveSection`, `findActiveHref`, `isActiveHref`, `SECTION_ICONS`.
- Added by UI.2: `NativeSelect` (styled native select for form/URL contracts), `Checkbox`, `AdvancedJson` (collapsed developer disclosure), `PublicBrandScope` and pure `public-brand-tokens` helpers (using `BrandPreviewResponse` and shared core brand contrast/default helpers; page-scope published brand tokens while operational `:root` tokens stay independent), `buildSearchUrl` (public queries stay in the URL; staff/portal queries never do), `shellSearchScope`/in-memory shell-search handoff (staff admin/account shell searches route to `/search?scope=staff` without writing the term into the URL; public shell searches keep shareable GET URLs), and typed property/CMS option editors (`property-editor-model`, `cms-field-options`) that preserve JSON value types and raw comma-separated option text while editing. Base typography (headings, paragraphs, lists) is restored in `globals.css` after Tailwind preflight, while kit components opt out of base margins explicitly.

Keyboard focus uses a global `:focus-visible` outline (`2px solid var(--ring)`, `2px` offset) in addition to component `focus-visible` utilities. Reduced motion is enforced by an unlayered `@media (prefers-reduced-motion: reduce)` rule so it wins over layered utilities without `!important`, and interactive components include `motion-reduce:` utilities.

## Twelve-section navigation map

`NAV_SECTIONS` in `apps/web/src/ui/nav.ts` is the single owner for the 12 sections:

| Section | Primary route | Additional destinations |
| --- | --- | --- |
| Overview | `/admin` | `/account`, `/admin/tasks`, `/admin/setup`, `/notices`, `/admin/help` |
| Website | `/admin/site` | `/admin/cms`, `/admin/studio`, `/admin/media`, `/media`, `/admin/navigation`, `/admin/seo`, `/search`, `/admin/localization`, `/localized`, `/brand`, `/maintenance` |
| Engagement | `/admin/engagement` | `/admin/forms`, `/admin/interactive`, `/admin/experiments`, `/engagement` |
| Customers | `/admin/crm` | `/admin/portal`, `/portal`, `/admin/documents` |
| Services | `/admin/catalog` | `/catalog`, `/admin/resources`, `/admin/memberships` |
| Appointments | `/admin/bookings` | `/admin/queue`, `/queue`, `/waitlist`, `/check-in`, `/staff`, `/book` |
| Marketing | `/admin/offers` | `/offers`, `/admin/funnels`, `/admin/loyalty`, `/admin/referrals`, `/admin/links` |
| Communications | `/admin/templates` | — |
| Sales & payments | `/admin/orders` | `/admin/quotes`, `/admin/payments`, `/admin/invoices`, `/admin/gift-cards`, `/gift-cards` |
| Automation | `/admin/jobs` | — |
| Analytics | `/admin#analytics` | Honest unavailable state on `/admin#analytics`; operational diagnostics link `/admin/health` |
| Settings | `/admin/business` | `/admin/brand`, `/admin/presets`, `/admin/roles`, `/admin/modules`, `/admin/health`, `/admin/backups`, `/admin/security`, `/admin/developer`, `/preferences`, `/cookies` |

Every destination is an existing page and each destination is owned by a single section (duplicate destinations were removed; `findActiveHref` resolves exact matches before nested prefixes so one destination is `aria-current="page"` and `/admin/business` belongs to Settings, not Overview/Services). `/admin` is an operational overview showing quick links, measured navigation coverage (`Stat`), and all 12 sections; the Analytics row uses `EmptyState` because outcomes reporting (M41/M42) is not implemented in this build rather than showing placeholder data. `/portal/help` provides the customer portal help/support destination from `PORTAL_NAV_ITEMS`. Existing admin/portal/public pages not listed in UI.2 remain on their previous markup until UI.3; legacy base styles use semantic tokens so they remain legible in light and dark.

## Dependency provenance

| Package | Version | License / use |
| --- | --- | --- |
| `tailwindcss`, `@tailwindcss/postcss` | 4.3.5 | MIT · utility CSS and Next PostCSS integration |
| `postcss` | 8.5.35 | MIT · CSS pipeline |
| `@radix-ui/react-dialog`, `react-tabs`, `react-select`, `react-label`, `react-slot` | 1.3.6, 1.2.6, 2.5.1, 2.1.21, 1.5.4 | MIT · accessible primitives |
| `lucide-react` | 1.96.0 | ISC · icons |
| `clsx`, `tailwind-merge` | 2.1.1, 3.7.3 | MIT · class composition |
| `class-variance-authority` | 0.7.1 | Apache-2.0 · component variants |
| `next/font/google` fonts | Instrument Sans, IBM Plex Mono | SIL Open Font License 1.1 (downloaded at build time) |

Components are original implementations following shadcn/ui-style copy-in structure (React + Radix + CVA + Tailwind), not copied from a restricted registry. No Aceternity/Magic UI/etc. assets were imported.

## Verification and gaps

- `bun run verify:ui1` runs `scripts/ui1-verify.ts`: static stack/export/nav/token-contrast checks plus fresh SQLite and PostgreSQL 19.0 production server checks over every static route, shell/nav markup, preserved legacy copy/hrefs, `/admin`, built CSS/JS assets, and token/focus/reduced-motion rules. UI.2 updated its static-route shell assertion so `/portal` and `/portal/*` expect `data-ui-shell="portal"` (legitimate UI.2 portal shell change) while every other static route still requires `data-ui-shell="operational"`.
- `bun run verify:ui2` runs `scripts/ui2-verify.ts`: static UI kit/structured-editor/brand-scope/portal/search/typography assertions, unit tests, and fresh SQLite and PostgreSQL 19.0 production server checks over the UI.2 core pages, portal shell isolation, preserved copy/links, public brand scope markers and schema level 91.
- Screenshots and ad-hoc Playwright interaction checks are evidence artifacts under `specs/testing/evidence/UI1/` and `specs/testing/evidence/UI2/`; they are not part of the deterministic gate. Storybook states, automated axe/accessibility scans, 200% zoom/screen-reader passes, and migration of the remaining pages belong to UI.3.
