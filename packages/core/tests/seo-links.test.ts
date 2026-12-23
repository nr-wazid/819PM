import { describe, expect, it } from "vitest";
import {
  classifyRawLink,
  extractStudioLinks,
  normalizeApprovedOrigin,
  planExternalChecks,
  resolveInternalLink,
} from "../src/seo-links";

describe("SEO link helpers", () => {
  it("extracts link props from page trees and overrides", () => {
    const tree = {
      schemaVersion: 1,
      root: {
        id: "root",
        type: "page",
        props: { title: "Home", href: "/home" },
        overrides: { mobile: { props: { url: "/mobile-home" } } },
        children: [
          {
            id: "btn-1",
            type: "button",
            props: { label: "About", href: "/about", nested: { link: "https://example.test/a" } },
            children: [],
          },
          {
            id: "card-1",
            type: "card",
            props: { title: "Card", destination: "/contact", link: "/ignored-empty?" },
            children: [
              {
                id: "btn-2",
                type: "button",
                props: { href: "/about" },
                children: [],
              },
            ],
          },
        ],
      },
    };
    expect(extractStudioLinks(tree)).toEqual([
      { nodeId: "root", prop: "href", target: "/home" },
      { nodeId: "root", prop: "mobile.url", target: "/mobile-home" },
      { nodeId: "btn-1", prop: "href", target: "/about" },
      { nodeId: "btn-1", prop: "nested.link", target: "https://example.test/a" },
      { nodeId: "card-1", prop: "destination", target: "/contact" },
      { nodeId: "card-1", prop: "link", target: "/ignored-empty?" },
      { nodeId: "btn-2", prop: "href", target: "/about" },
    ]);
  });

  it("normalizes approved external origins", () => {
    expect(normalizeApprovedOrigin(" https://Example.Test:443/ ")).toBe("https://example.test");
    expect(normalizeApprovedOrigin("http://127.0.0.1:8080")).toBe("http://127.0.0.1:8080");
    expect(normalizeApprovedOrigin("ftp://example.test")).toBeNull();
    expect(normalizeApprovedOrigin("https://example.test/path")).toBeNull();
    expect(normalizeApprovedOrigin("https://user:pass@example.test")).toBeNull();
    expect(normalizeApprovedOrigin("https://example.test?q=1")).toBeNull();
    expect(normalizeApprovedOrigin("")).toBeNull();
  });

  it("classifies raw links and resolves routes and redirects", () => {
    expect(classifyRawLink("#section", "/home")).toEqual({ kind: "skip", reason: "fragment" });
    expect(classifyRawLink("mailto:a@example.test", "/home")).toEqual({
      kind: "skip",
      reason: "non_web_mailto",
    });
    expect(classifyRawLink("javascript:alert(1)", "/home")).toEqual({
      kind: "unsafe",
      reason: "unsupported_scheme",
    });
    expect(classifyRawLink("/about?x=1#team", "/home")).toEqual({
      kind: "internal",
      path: "/about",
    });
    expect(classifyRawLink("about", "/home")).toEqual({ kind: "internal", path: "/about" });
    expect(classifyRawLink("https://site.test/about?x=1", "/home", "https://site.test")).toEqual({
      kind: "internal",
      path: "/about",
    });
    expect(classifyRawLink("https://outside.test/x", "/home", "https://site.test")).toEqual({
      kind: "external",
      url: "https://outside.test/x",
      origin: "https://outside.test",
    });
    expect(classifyRawLink("//outside.test/x", "/home")).toEqual({
      kind: "external",
      url: "https://outside.test/x",
      origin: "https://outside.test",
    });
    const routes = [
      { locale: "en", path: "/home", kind: "page" as const, targetKey: "page:home" },
      { locale: "en", path: "/about", kind: "page" as const, targetKey: "page:about" },
      { locale: "en", path: "/old-about", kind: "redirect" as const, targetKey: "/about" },
      { locale: "en", path: "/loop-a", kind: "redirect" as const, targetKey: "/loop-b" },
      { locale: "en", path: "/loop-b", kind: "redirect" as const, targetKey: "/loop-a" },
      { locale: "en", path: "/posts/:slug", kind: "page" as const, targetKey: "page:posts" },
    ];
    expect(resolveInternalLink("/about", "en", routes)).toEqual({
      status: "ok",
      resolvedPath: "/about",
      routePattern: "/about",
      params: {},
    });
    expect(resolveInternalLink("/posts/hello", "en", routes)).toEqual({
      status: "ok",
      resolvedPath: "/posts/hello",
      routePattern: "/posts/:slug",
      params: { slug: "hello" },
    });
    expect(resolveInternalLink("/old-about", "en", routes)).toEqual({
      status: "redirected",
      resolvedPath: "/about",
      routePattern: "/about",
      params: {},
      redirects: 1,
    });
    expect(resolveInternalLink("/missing", "en", routes)).toEqual({
      status: "broken",
      reason: "target_missing",
    });
    expect(resolveInternalLink("/loop-a", "en", routes)).toEqual({
      status: "broken",
      reason: "redirect_loop",
    });
  });

  it("bounds approved external checks", () => {
    const targets = [
      { target: "https://approved.test/1", origin: "https://approved.test" },
      { target: "https://approved.test/1", origin: "https://approved.test" },
      { target: "https://unapproved.test/x", origin: "https://unapproved.test" },
      { target: "https://approved.test/2", origin: "https://approved.test" },
      { target: "https://approved.test/3", origin: "https://approved.test" },
    ];
    expect(planExternalChecks(targets, ["https://approved.test"], 2)).toEqual([
      {
        target: "https://approved.test/1",
        origin: "https://approved.test",
        approved: true,
        check: true,
        reason: null,
      },
      {
        target: "https://unapproved.test/x",
        origin: "https://unapproved.test",
        approved: false,
        check: false,
        reason: "destination_not_approved",
      },
      {
        target: "https://approved.test/2",
        origin: "https://approved.test",
        approved: true,
        check: true,
        reason: null,
      },
      {
        target: "https://approved.test/3",
        origin: "https://approved.test",
        approved: true,
        check: false,
        reason: "external_check_limit",
      },
    ]);
  });
});
