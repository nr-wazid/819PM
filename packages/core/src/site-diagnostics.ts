import { contrastRatio } from "./brand";

export const SITE_DIAGNOSTIC_CATEGORIES = ["contrast", "alt_text", "focus", "performance"] as const;
export type SiteDiagnosticCategory = (typeof SITE_DIAGNOSTIC_CATEGORIES)[number];

export type SiteDiagnosticSeverity = "info" | "warning" | "error";

export interface SiteDiagnosticFinding {
  readonly category: SiteDiagnosticCategory;
  readonly rule: string;
  readonly severity: SiteDiagnosticSeverity;
  readonly subject: string;
  readonly nodeId: string | null;
  readonly message: string;
  readonly detail: Record<string, unknown>;
}

export interface SiteDiagnosticSummary {
  readonly total: number;
  readonly errors: number;
  readonly warnings: number;
  readonly infos: number;
  readonly byCategory: Readonly<Record<SiteDiagnosticCategory, number>>;
}

export interface SiteDiagnosticAssetInput {
  readonly assetVersionId: string;
  readonly size: number;
  readonly variants: readonly unknown[];
}

export interface SiteDiagnosticBrandInput {
  readonly components: {
    readonly button: { readonly background: string; readonly color: string };
    readonly body: { readonly background: string; readonly color: string };
  };
}

export interface SiteDiagnosticPageInput {
  readonly pageKey: string;
  readonly locale: string;
  readonly path: string;
  readonly tree: unknown;
}

export interface SiteDiagnosticManifestInput {
  readonly pages: readonly SiteDiagnosticPageInput[];
  readonly assets: readonly SiteDiagnosticAssetInput[];
  readonly brand: SiteDiagnosticBrandInput | null;
}

export const SITE_DIAGNOSTIC_MIN_CONTRAST = 4.5;
export const SITE_DIAGNOSTIC_MAX_PAGE_NODES = 30;
export const SITE_DIAGNOSTIC_LARGE_ASSET_BYTES = 1_000_000;
export const SITE_DIAGNOSTIC_TOTAL_ASSET_BYTES = 5_000_000;

export const SITE_MANUAL_CHECKS = [
  {
    key: "keyboard-navigation",
    label: "Keyboard-only navigation",
    description:
      "Use Tab, Shift+Tab, Enter/Space and Escape through header, menus, actions and footer without a pointer.",
  },
  {
    key: "focus-visible-and-return",
    label: "Visible focus and Escape return",
    description:
      "Confirm every focused control is visibly outlined and closing a submenu or drawer returns focus to its opener.",
  },
  {
    key: "screen-reader-structure",
    label: "Screen-reader landmarks and names",
    description:
      "Verify landmark regions, heading order and accessible names in a screen reader alongside automated findings.",
  },
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function childNodes(node: Record<string, unknown>): Record<string, unknown>[] {
  const children = node.children;
  if (!Array.isArray(children)) return [];
  return children.filter((child): child is Record<string, unknown> => isRecord(child));
}

function accessibleName(props: Record<string, unknown>): string | null {
  for (const key of ["label", "text", "title", "name"]) {
    const value = props[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return null;
}

export function runSiteDiagnostics(manifest: SiteDiagnosticManifestInput): {
  readonly findings: readonly SiteDiagnosticFinding[];
  readonly summary: SiteDiagnosticSummary;
} {
  const findings: SiteDiagnosticFinding[] = [];

  if (manifest.brand) {
    const pairs = [
      {
        subject: "brand.components.button",
        label: "button text",
        foreground: manifest.brand.components.button.color,
        background: manifest.brand.components.button.background,
      },
      {
        subject: "brand.components.body",
        label: "body text",
        foreground: manifest.brand.components.body.color,
        background: manifest.brand.components.body.background,
      },
    ];
    for (const pair of pairs) {
      const ratio = contrastRatio(pair.foreground, pair.background);
      if (ratio !== null && ratio < SITE_DIAGNOSTIC_MIN_CONTRAST) {
        findings.push({
          category: "contrast",
          rule: "contrast_low",
          severity: "error",
          subject: pair.subject,
          nodeId: null,
          message: `${pair.label} contrast ratio ${ratio.toFixed(2)} is below ${SITE_DIAGNOSTIC_MIN_CONTRAST}:1.`,
          detail: {
            ratio: Number(ratio.toFixed(2)),
            foreground: pair.foreground,
            background: pair.background,
          },
        });
      }
    }
  }

  for (const page of manifest.pages) {
    const subject = `page:${page.pageKey}:${page.locale}`;
    let nodeCount = 0;
    const visit = (node: Record<string, unknown>) => {
      nodeCount += 1;
      const nodeId = typeof node.id === "string" && node.id.length > 0 ? node.id : null;
      const type = typeof node.type === "string" ? node.type : "unknown";
      const props = isRecord(node.props) ? node.props : {};
      if (type === "image" || typeof props.assetVersionId === "string") {
        const decorative = props.decorative === true;
        const alt = props.alt;
        if (!decorative && (typeof alt !== "string" || alt.trim().length === 0)) {
          findings.push({
            category: "alt_text",
            rule: "image_alt_missing",
            severity: "error",
            subject,
            nodeId,
            message: `Image node ${nodeId ?? "unknown"} on ${page.path} needs non-empty alt text or decorative:true.`,
            detail: { pageKey: page.pageKey, locale: page.locale, path: page.path },
          });
        }
      }
      if (type === "button" || props.role === "button") {
        if (accessibleName(props) === null) {
          findings.push({
            category: "focus",
            rule: "interactive_name_missing",
            severity: "error",
            subject,
            nodeId,
            message: `Interactive node ${nodeId ?? "unknown"} has no accessible label or text.`,
            detail: { pageKey: page.pageKey, locale: page.locale, path: page.path },
          });
        }
      }
      const tabIndex = props.tabIndex ?? props.tabindex;
      if (typeof tabIndex === "number" && Number.isFinite(tabIndex) && tabIndex > 0) {
        findings.push({
          category: "focus",
          rule: "positive_tabindex",
          severity: "warning",
          subject,
          nodeId,
          message: `Node ${nodeId ?? "unknown"} uses positive tabIndex ${tabIndex}, which disrupts natural focus order.`,
          detail: { pageKey: page.pageKey, locale: page.locale, path: page.path, tabIndex },
        });
      }
      for (const child of childNodes(node)) visit(child);
    };
    if (isRecord(page.tree) && isRecord(page.tree.root)) {
      visit(page.tree.root);
    } else if (isRecord(page.tree)) {
      visit(page.tree);
    }
    if (nodeCount > SITE_DIAGNOSTIC_MAX_PAGE_NODES) {
      findings.push({
        category: "performance",
        rule: "large_page_tree",
        severity: "warning",
        subject,
        nodeId: null,
        message: `Page ${page.path} has ${nodeCount} nodes (limit ${SITE_DIAGNOSTIC_MAX_PAGE_NODES}).`,
        detail: {
          pageKey: page.pageKey,
          locale: page.locale,
          path: page.path,
          nodeCount,
          limit: SITE_DIAGNOSTIC_MAX_PAGE_NODES,
        },
      });
    }
  }

  let totalAssetBytes = 0;
  for (const asset of manifest.assets) {
    totalAssetBytes += Math.max(0, asset.size);
    if (asset.size > SITE_DIAGNOSTIC_LARGE_ASSET_BYTES) {
      findings.push({
        category: "performance",
        rule: "large_asset",
        severity: "warning",
        subject: `asset:${asset.assetVersionId}`,
        nodeId: null,
        message: `Asset ${asset.assetVersionId} is ${asset.size} bytes (limit ${SITE_DIAGNOSTIC_LARGE_ASSET_BYTES}).`,
        detail: { assetVersionId: asset.assetVersionId, size: asset.size },
      });
    }
    if (asset.variants.length === 0) {
      findings.push({
        category: "performance",
        rule: "asset_variants_missing",
        severity: "error",
        subject: `asset:${asset.assetVersionId}`,
        nodeId: null,
        message: `Asset ${asset.assetVersionId} has no responsive variants.`,
        detail: { assetVersionId: asset.assetVersionId },
      });
    }
  }
  if (totalAssetBytes > SITE_DIAGNOSTIC_TOTAL_ASSET_BYTES) {
    findings.push({
      category: "performance",
      rule: "page_weight_high",
      severity: "warning",
      subject: "release.assets",
      nodeId: null,
      message: `Release assets total ${totalAssetBytes} bytes (limit ${SITE_DIAGNOSTIC_TOTAL_ASSET_BYTES}).`,
      detail: { totalBytes: totalAssetBytes, limit: SITE_DIAGNOSTIC_TOTAL_ASSET_BYTES },
    });
  }

  const categoryOrder = new Map(
    SITE_DIAGNOSTIC_CATEGORIES.map((category, index) => [category, index]),
  );
  const sorted = [...findings].sort((a, b) => {
    const categoryDelta =
      (categoryOrder.get(a.category) ?? 0) - (categoryOrder.get(b.category) ?? 0);
    if (categoryDelta !== 0) return categoryDelta;
    const subjectDelta = a.subject.localeCompare(b.subject);
    if (subjectDelta !== 0) return subjectDelta;
    const ruleDelta = a.rule.localeCompare(b.rule);
    if (ruleDelta !== 0) return ruleDelta;
    return (a.nodeId ?? "").localeCompare(b.nodeId ?? "");
  });
  const byCategory = Object.fromEntries(
    SITE_DIAGNOSTIC_CATEGORIES.map((category) => [
      category,
      sorted.filter((finding) => finding.category === category).length,
    ]),
  ) as Record<SiteDiagnosticCategory, number>;
  const summary: SiteDiagnosticSummary = {
    total: sorted.length,
    errors: sorted.filter((finding) => finding.severity === "error").length,
    warnings: sorted.filter((finding) => finding.severity === "warning").length,
    infos: sorted.filter((finding) => finding.severity === "info").length,
    byCategory,
  };
  return { findings: sorted, summary };
}
