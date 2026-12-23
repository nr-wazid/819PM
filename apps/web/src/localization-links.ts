import {
  type LocalizationLinksResponse,
  localizationLinksResponseSchema,
  siteManifestSchema,
} from "@sbp/contracts";
import { localeDirection } from "@sbp/core";
import type { UnitOfWorkContext } from "@sbp/database";

export async function resolvePublishedLanguageLinks(
  tx: UnitOfWorkContext,
  input: {
    readonly subject: string;
    readonly locale: string;
  },
): Promise<LocalizationLinksResponse> {
  const live = await tx.site.getLive();
  let revisionId: string | null = null;
  let links: { locale: string; path: string; direction: "ltr" | "rtl" }[] = [];
  if (live.releaseId) {
    const release = await tx.site.getRelease(live.releaseId);
    if (release?.state === "active") {
      const raw = await tx.site.getReleaseManifest(live.releaseId);
      const parsed = raw ? siteManifestSchema.safeParse(raw) : null;
      if (release && parsed?.success) {
        revisionId = release.id;
        links = parsed.data.pages
          .filter(
            (page) =>
              page.pageKey === input.subject &&
              page.access === "public" &&
              parsed.data.routes.some(
                (route) =>
                  route.locale === page.locale && route.path === page.path && route.kind === "page",
              ),
          )
          .map((page) => ({
            locale: page.locale,
            path: page.path,
            direction: localeDirection(page.locale),
          }))
          .sort((left, right) => left.locale.localeCompare(right.locale));
      }
    }
  }
  return localizationLinksResponseSchema.parse({
    subject: input.subject,
    locale: input.locale,
    revisionId,
    generation: live.generation,
    links,
  });
}
