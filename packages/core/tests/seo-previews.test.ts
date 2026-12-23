import { describe, expect, it } from "vitest";
import {
  buildSeoLocalSearchPreview,
  buildSeoLocalSocialPreview,
  buildSeoProviderPreview,
  getSeoPreviewProvider,
  SEO_PREVIEW_PROVIDERS,
  truncateSeoPreviewText,
} from "../src/seo-previews";

describe("SEO previews", () => {
  it("truncates preview text with an ellipsis and exposes provider limits", () => {
    expect(truncateSeoPreviewText("Short title", 60)).toEqual({
      value: "Short title",
      truncated: false,
    });
    const long = truncateSeoPreviewText("a".repeat(80), 20);
    expect(long.truncated).toBe(true);
    expect(long.value.length).toBe(20);
    expect(long.value.endsWith("…")).toBe(true);
    expect(SEO_PREVIEW_PROVIDERS.map((provider) => provider.key)).toEqual([
      "google",
      "bing",
      "facebook",
      "x",
    ]);
    expect(getSeoPreviewProvider("google")?.kind).toBe("search");
    expect(getSeoPreviewProvider("x")?.kind).toBe("social");
    expect(getSeoPreviewProvider("unknown")).toBeNull();
  });

  it("builds local search and social card previews", () => {
    const input = {
      title: "A very long title ".repeat(6),
      description: "A detailed description ".repeat(12),
      canonical: "https://example.test/services/tea",
      siteName: "Acme Services",
      imageUrl: "https://example.test/api/v1/public/assets/a/content",
      imageAlt: "Tea cup",
      hasRichResult: true,
    };
    const search = buildSeoLocalSearchPreview(input);
    expect(search.title.length).toBe(60);
    expect(search.description.length).toBe(160);
    expect(search.displayUrl).toBe("example.test/services/tea");
    expect(search.siteName).toBe("Acme Services");
    expect(search.truncatedTitle).toBe(true);
    expect(search.truncatedDescription).toBe(true);

    const social = buildSeoLocalSocialPreview(input);
    expect(social.title.length).toBe(70);
    expect(social.description.length).toBe(200);
    expect(social.card).toBe("summary_large_image");
    expect(social.imageUrl).toBe(input.imageUrl);
    expect(social.imageAlt).toBe("Tea cup");

    const withoutImage = buildSeoLocalSocialPreview({ ...input, imageUrl: null, imageAlt: null });
    expect(withoutImage.card).toBe("summary");
    expect(withoutImage.imageUrl).toBeNull();

    const google = getSeoPreviewProvider("google");
    expect(google).not.toBeNull();
    if (!google) throw new Error("google provider missing");
    const googlePreview = buildSeoProviderPreview(google, input);
    expect(googlePreview.richResult).toBe(true);
    expect(googlePreview.card).toBeNull();
    expect(googlePreview.imageUrl).toBeNull();
    expect(googlePreview.maxTitle).toBe(60);
    expect(googlePreview.maxDescription).toBe(160);

    const facebook = getSeoPreviewProvider("facebook");
    if (!facebook) throw new Error("facebook provider missing");
    const facebookPreview = buildSeoProviderPreview(facebook, input);
    expect(facebookPreview.richResult).toBe(false);
    expect(facebookPreview.card).toBe("summary_large_image");
    expect(facebookPreview.imageUrl).toBe(input.imageUrl);
    expect(facebookPreview.title.length).toBe(70);
  });
});
