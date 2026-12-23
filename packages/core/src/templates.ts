import { STUDIO_COMPONENT_TYPES, type StudioValidationIssue, validateStudioTree } from "./studio";

export const TEMPLATE_CONTENT_SCHEMA_VERSION = 1 as const;
export const TEMPLATE_REQUIRES_SCHEMA_VERSION = 1 as const;

export interface TemplateForbiddenIssue {
  readonly path: string;
  readonly message: string;
}

const SENSITIVE_KEY_PATTERN =
  /(password|passwd|secret|token|credential|cookie|authorization|api[_-]?key|private[_-]?key|customer|recipients?|patient|ssn)/i;
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const SECRET_VALUE_PATTERN =
  /(sk_live_|pk_live_|-----BEGIN [A-Z ]*PRIVATE KEY-----|Bearer\s+[A-Za-z0-9._-]{8,})/;
const PHONE_PATTERN = /^\+?\d[\d\s().-]{7,}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function validateTemplateSectionNode(node: unknown):
  | {
      readonly ok: true;
      readonly node: Record<string, unknown>;
      readonly componentTypes: readonly string[];
    }
  | { readonly ok: false; readonly issues: readonly StudioValidationIssue[] } {
  if (!isRecord(node)) {
    return {
      ok: false,
      issues: [
        {
          code: "invalid_template_node",
          nodeId: null,
          path: "content.node",
          message: "Template section node must be a JSON object.",
        },
      ],
    };
  }
  const wrapped = {
    schemaVersion: 1,
    root: {
      id: "__template_root__",
      type: "page",
      props: { title: "Template" },
      children: [cloneJson(node)],
    },
  };
  const result = validateStudioTree(wrapped as unknown as Parameters<typeof validateStudioTree>[0]);
  if (!result.ok) return { ok: false, issues: result.issues };
  if (node.type !== "section") {
    return {
      ok: false,
      issues: [
        {
          code: "section_required",
          nodeId: typeof node.id === "string" ? node.id : null,
          path: "content.node.type",
          message: "Section templates must provide a node with type section.",
        },
      ],
    };
  }
  return {
    ok: true,
    node: cloneJson(node),
    componentTypes: collectTemplateComponentTypes(node),
  };
}

export function collectTemplateComponentTypes(value: unknown): string[] {
  const types = new Set<string>();
  const visit = (entry: unknown): void => {
    if (Array.isArray(entry)) {
      for (const item of entry) visit(item);
      return;
    }
    if (!isRecord(entry)) return;
    if (typeof entry.type === "string" && entry.type.length > 0) types.add(entry.type);
    if (Array.isArray(entry.children)) {
      for (const child of entry.children) visit(child);
    }
  };
  visit(value);
  return [...types].sort();
}

export function collectTemplateAssetVersionIds(value: unknown): string[] {
  const ids = new Set<string>();
  const visit = (entry: unknown): void => {
    if (Array.isArray(entry)) {
      for (const item of entry) visit(item);
      return;
    }
    if (!isRecord(entry)) return;
    for (const [key, nested] of Object.entries(entry)) {
      if (key === "assetVersionId" && typeof nested === "string" && nested.length > 0) {
        ids.add(nested);
      } else {
        visit(nested);
      }
    }
  };
  visit(value);
  return [...ids].sort();
}

export function collectTemplateNodeIds(node: unknown): string[] {
  const ids: string[] = [];
  const visit = (entry: unknown): void => {
    if (Array.isArray(entry)) {
      for (const item of entry) visit(item);
      return;
    }
    if (!isRecord(entry)) return;
    if (typeof entry.id === "string" && typeof entry.type === "string") ids.push(entry.id);
    if (Array.isArray(entry.children)) {
      for (const child of entry.children) visit(child);
    }
  };
  visit(node);
  return ids;
}

export function scanTemplateForbiddenData(
  value: unknown,
  rootPath = "content",
): TemplateForbiddenIssue | null {
  const visit = (entry: unknown, path: string): TemplateForbiddenIssue | null => {
    if (typeof entry === "string") {
      if (EMAIL_PATTERN.test(entry)) {
        return {
          path,
          message: "Template content must not contain customer emails or live recipients.",
        };
      }
      if (SECRET_VALUE_PATTERN.test(entry)) {
        return {
          path,
          message: "Template content must not contain secrets or credentials.",
        };
      }
      if (PHONE_PATTERN.test(entry)) {
        return {
          path,
          message: "Template content must not contain customer phone numbers.",
        };
      }
      return null;
    }
    if (Array.isArray(entry)) {
      for (const [index, item] of entry.entries()) {
        const issue = visit(item, `${path}[${index}]`);
        if (issue) return issue;
      }
      return null;
    }
    if (isRecord(entry)) {
      for (const [key, nested] of Object.entries(entry)) {
        const keyPath = `${path}.${key}`;
        if (SENSITIVE_KEY_PATTERN.test(key)) {
          return {
            path: keyPath,
            message: `Template content must not include sensitive key ${key}.`,
          };
        }
        const issue = visit(nested, keyPath);
        if (issue) return issue;
      }
    }
    return null;
  };
  return visit(value, rootPath);
}

export function instantiateTemplateNode(input: {
  readonly node: Record<string, unknown>;
  readonly generateId: () => string;
  readonly templateLink?: Readonly<Record<string, unknown>>;
}): {
  readonly node: Record<string, unknown>;
  readonly mapping: ReadonlyMap<string, string>;
  readonly nodeIds: readonly string[];
} {
  const mapping = new Map<string, string>();
  const collect = (entry: unknown): void => {
    if (Array.isArray(entry)) {
      for (const item of entry) collect(item);
      return;
    }
    if (!isRecord(entry)) return;
    if (typeof entry.id === "string" && typeof entry.type === "string") {
      mapping.set(entry.id, input.generateId());
    }
    if (Array.isArray(entry.children)) {
      for (const child of entry.children) collect(child);
    }
  };
  collect(input.node);
  const rewriteString = (value: string): string => {
    let result = value;
    for (const [oldId, newId] of mapping) {
      result = result.split(`@node:${oldId}`).join(`@node:${newId}`);
    }
    return result;
  };
  const clone = (entry: unknown): unknown => {
    if (typeof entry === "string") return rewriteString(entry);
    if (Array.isArray(entry)) return entry.map((item) => clone(item));
    if (isRecord(entry)) {
      const result: Record<string, unknown> = {};
      for (const [key, nested] of Object.entries(entry)) {
        if (key === "id" && typeof nested === "string" && mapping.has(nested)) {
          result[key] = mapping.get(nested);
        } else {
          result[key] = clone(nested);
        }
      }
      return result;
    }
    return entry;
  };
  const cloned = clone(input.node) as Record<string, unknown>;
  if (input.templateLink) {
    const props = isRecord(cloned.props) ? cloned.props : {};
    cloned.props = { ...props, templateLink: { ...input.templateLink } };
  }
  return {
    node: cloned,
    mapping,
    nodeIds: [...mapping.values()],
  };
}

export function templateComponentSupported(type: string): boolean {
  return (STUDIO_COMPONENT_TYPES as readonly string[]).includes(type);
}
