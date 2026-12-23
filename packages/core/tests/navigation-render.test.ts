import { describe, expect, it } from "vitest";
import { renderAccessibleMenuHtml } from "../src/navigation-render";

const tree = {
  items: [
    {
      id: "home",
      label: "Home",
      target: { kind: "subject" as const, subject: "home" },
      children: [],
    },
    {
      id: "services",
      label: "Tea & <Cake>",
      target: { kind: "subject" as const, subject: "services" },
      children: [
        {
          id: "faq",
          label: "FAQ",
          target: { kind: "external" as const, url: "https://example.test/faq?a=1&b=2" },
          children: [],
        },
      ],
    },
    {
      id: "about",
      label: "About",
      target: { kind: "subject" as const, subject: "about" },
      children: [],
    },
  ],
};
const targets = [
  { nodeId: "home", subject: "subject:home", kind: "subject" as const, destination: "/home" },
  {
    nodeId: "services",
    subject: "subject:services",
    kind: "subject" as const,
    destination: "/services",
  },
  {
    nodeId: "faq",
    subject: "external:https://example.test/faq",
    kind: "external" as const,
    destination: "https://example.test/faq?a=1&b=2",
  },
  { nodeId: "about", subject: "subject:about", kind: "subject" as const, destination: "/about" },
];

describe("accessible navigation renderer", () => {
  it("renders dropdown disclosures without hover and escapes labels/hrefs", () => {
    const html = renderAccessibleMenuHtml({
      menuKey: "header",
      locale: "en",
      layout: "dropdown",
      tree,
      targets,
      currentPath: "/about",
    });
    expect(html).toContain('data-layout="dropdown"');
    expect(html).toContain(
      '<details class="nav-disclosure"><summary>Show Tea &amp; &lt;Cake&gt; submenu</summary>',
    );
    expect(html).toContain('href="/home"');
    expect(html).toContain('href="/services"');
    expect(html).toContain('href="https://example.test/faq?a=1&amp;b=2"');
    expect(html).toContain('href="/about" aria-current="page"');
    expect(html).not.toMatch(/hover|onmouseover/i);
  });

  it("renders mega columns and compact drawer summaries with all destinations", () => {
    const mega = renderAccessibleMenuHtml({
      menuKey: "footer",
      locale: "en",
      layout: "mega",
      tree,
      targets,
      currentPath: "/home",
    });
    expect(mega).toContain('data-layout="mega"');
    expect(mega).toContain('class="nav-mega-columns"');
    expect(mega).toContain('<section class="nav-mega-column" aria-label="Tea &amp; &lt;Cake&gt;">');
    expect(mega).toContain('href="/home" aria-current="page"');
    expect(mega).toContain('href="https://example.test/faq?a=1&amp;b=2"');

    const drawer = renderAccessibleMenuHtml({
      menuKey: "mobile",
      locale: "en",
      layout: "drawer",
      tree,
      targets,
      currentPath: "/services",
    });
    expect(drawer).toContain('<details class="nav-drawer"><summary>Menu</summary>');
    expect(drawer).toContain('data-layout="drawer"');
    expect(drawer).toContain('href="/about"');
    expect(drawer).toContain('href="/services" aria-current="page"');
    expect(drawer).not.toContain('aria-current="page">About');

    const unresolved = renderAccessibleMenuHtml({
      menuKey: "broken",
      locale: "en",
      layout: "bar",
      tree,
      targets: targets.filter((target) => target.nodeId !== "about"),
      currentPath: "/",
    });
    expect(unresolved).toContain('aria-disabled="true"');
    expect(unresolved).not.toContain('href="/about"');
  });
});
