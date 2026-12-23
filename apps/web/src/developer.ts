import {
  API_MAJOR,
  connectionCreateRequestSchema,
  connectionListResponseSchema,
  connectionSummarySchema,
  connectionTestResponseSchema,
  type DeveloperOperation,
  type DeveloperOperationGrant,
  developerOperationsResponseSchema,
  developerTraceResponseSchema,
  type ExtensionIssue,
  type ExtensionManifest,
  type ExtensionPreviewResponse,
  type ExtensionTrust,
  extensionCandidateSchema,
  extensionListResponseSchema,
  extensionManifestSchema,
  extensionPreviewResponseSchema,
  extensionResponseSchema,
  outboundDeliveryDispositionSchema,
  outboundDeliveryEnqueueResponseSchema,
  outboundDeliveryRequestSchema,
  outboundDeliveryRetryResponseSchema,
  outboundSubscriptionDisableResponseSchema,
  outboundSubscriptionResponseSchema,
  outboundSubscriptionSecretResponseSchema,
  outboundSubscriptionUpsertRequestSchema,
  type ThirdPartyCapability,
  type ThirdPartyModuleIssue,
  type ThirdPartyModuleManifest,
} from "@sbp/contracts";
import type { ExtensionRecord } from "@sbp/database";
import { z } from "zod";

export const DEVELOPER_CONTRACT_VERSION = "1.0.0";
export const DEVELOPER_INTENTS = Object.freeze({
  clientCreate: "developer.client.create",
  clientRevoke: "developer.client.revoke",
  extensionInstall: "developer.extension.install",
});
export const EXTENSION_SUPPORTED_SCOPES = Object.freeze([
  "connections.read",
  "content.read",
  "deliveries.read",
  "deliveries.retry",
  "integrations.manage",
  "site.publish",
  "subscriptions.manage",
  "subscriptions.read",
]);

const emptyRequestSchema = z.object({}).strict();

function jsonSchema(schema: z.ZodType, io: "input" | "output"): Record<string, unknown> {
  const result = z.toJSONSchema(schema, { io });
  return result as Record<string, unknown>;
}

interface OperationDefinition {
  readonly id: string;
  readonly method: string;
  readonly path: string;
  readonly summary: string;
  readonly mutation: boolean;
  readonly requiresIntent: boolean;
  readonly requiresIdempotency: boolean;
  readonly grant: DeveloperOperationGrant;
  readonly request: z.ZodType;
  readonly response: z.ZodType;
  readonly examples: {
    readonly request: unknown;
    readonly response: unknown;
  };
}

const OPERATION_DEFINITIONS: readonly OperationDefinition[] = Object.freeze([
  {
    id: "connections.create",
    method: "POST",
    path: "/api/v1/connections",
    summary: "Create a provider connection with separate secret storage",
    mutation: true,
    requiresIntent: true,
    requiresIdempotency: true,
    grant: { kind: "ability", key: "integrations.manage" },
    request: connectionCreateRequestSchema,
    response: connectionSummarySchema,
    examples: {
      request: {
        kind: "crm",
        provider: "test",
        label: "Example provider",
        config: { baseUrl: "http://127.0.0.1:4000" },
        scopes: ["contacts.read"],
      },
      response: {
        id: "conn_example",
        kind: "crm",
        provider: "test",
        label: "Example provider",
        config: { baseUrl: "http://127.0.0.1:4000" },
        scopes: ["contacts.read"],
        state: "configured",
        capabilities: [],
        checkedAt: null,
        lastErrorCode: null,
        createdAt: 0,
        updatedAt: 0,
        revision: 1,
      },
    },
  },
  {
    id: "connections.test",
    method: "POST",
    path: "/api/v1/connections/{id}/test",
    summary: "Run the bounded non-mutating provider capability test",
    mutation: true,
    requiresIntent: true,
    requiresIdempotency: true,
    grant: { kind: "ability", key: "integrations.manage" },
    request: emptyRequestSchema,
    response: connectionTestResponseSchema,
    examples: {
      request: {},
      response: {
        capabilities: ["contacts.read"],
        checkedAt: 1730000000000,
        state: "connected",
      },
    },
  },
  {
    id: "connections.outboundDelivery",
    method: "POST",
    path: "/api/v1/connections/{id}/outbound-deliveries",
    summary: "Queue one idempotent signed outbound webhook delivery",
    mutation: true,
    requiresIntent: true,
    requiresIdempotency: true,
    grant: { kind: "ability", key: "integrations.manage" },
    request: outboundDeliveryRequestSchema,
    response: outboundDeliveryEnqueueResponseSchema,
    examples: {
      request: {
        eventId: "evt-example",
        eventType: "contact.created",
        payload: { example: true },
      },
      response: { jobId: "job_example" },
    },
  },
  {
    id: "apiConnections.list",
    method: "GET",
    path: "/api/v1/api/connections",
    summary: "List connections with a connections.read API credential",
    mutation: false,
    requiresIntent: false,
    requiresIdempotency: false,
    grant: { kind: "apiScope", key: "connections.read" },
    request: emptyRequestSchema,
    response: connectionListResponseSchema,
    examples: { request: {}, response: { connections: [] } },
  },
  {
    id: "apiDeliveries.get",
    method: "GET",
    path: "/api/v1/api/connections/{id}/outbound-deliveries/{eventId}",
    summary: "Read outbound delivery disposition with a deliveries.read credential",
    mutation: false,
    requiresIntent: false,
    requiresIdempotency: false,
    grant: { kind: "apiScope", key: "deliveries.read" },
    request: emptyRequestSchema,
    response: outboundDeliveryDispositionSchema,
    examples: {
      request: {},
      response: {
        eventId: "evt-example",
        disposition: "delivered",
        jobState: "completed",
        attempts: [],
      },
    },
  },
  {
    id: "apiSubscriptions.get",
    method: "GET",
    path: "/api/v1/api/connections/{id}/subscription",
    summary: "Read the outbound subscription with a subscriptions.read credential",
    mutation: false,
    requiresIntent: false,
    requiresIdempotency: false,
    grant: { kind: "apiScope", key: "subscriptions.read" },
    request: emptyRequestSchema,
    response: outboundSubscriptionResponseSchema,
    examples: {
      request: {},
      response: {
        subscription: {
          id: "subscription_example",
          connectionId: "conn_example",
          url: "https://example.test/hook",
          eventTypes: ["integration.checked"],
          enabled: true,
          createdAt: 0,
          updatedAt: 0,
          revision: 1,
        },
      },
    },
  },
  {
    id: "apiSubscriptions.upsert",
    method: "PUT",
    path: "/api/v1/api/connections/{id}/subscription",
    summary: "Create or update the outbound subscription with a subscriptions.manage credential",
    mutation: true,
    requiresIntent: true,
    requiresIdempotency: true,
    grant: { kind: "apiScope", key: "subscriptions.manage" },
    request: outboundSubscriptionUpsertRequestSchema,
    response: outboundSubscriptionResponseSchema,
    examples: {
      request: { url: "https://example.test/hook", eventTypes: ["integration.checked"] },
      response: {
        subscription: {
          id: "subscription_example",
          connectionId: "conn_example",
          url: "https://example.test/hook",
          eventTypes: ["integration.checked"],
          enabled: true,
          createdAt: 0,
          updatedAt: 0,
          revision: 1,
        },
      },
    },
  },
  {
    id: "apiSubscriptions.rotateSecret",
    method: "POST",
    path: "/api/v1/api/connections/{id}/subscription/rotate-secret",
    summary:
      "Rotate the outbound subscription signing secret with a subscriptions.manage credential",
    mutation: true,
    requiresIntent: true,
    requiresIdempotency: true,
    grant: { kind: "apiScope", key: "subscriptions.manage" },
    request: emptyRequestSchema,
    response: outboundSubscriptionSecretResponseSchema,
    examples: {
      request: {},
      response: {
        subscription: {
          id: "subscription_example",
          connectionId: "conn_example",
          url: "https://example.test/hook",
          eventTypes: ["integration.checked"],
          enabled: true,
          createdAt: 0,
          updatedAt: 0,
          revision: 2,
        },
        secret: "whsec_exampleexampleexample",
      },
    },
  },
  {
    id: "apiSubscriptions.disable",
    method: "DELETE",
    path: "/api/v1/api/connections/{id}/subscription",
    summary: "Disable the outbound subscription with a subscriptions.manage credential",
    mutation: true,
    requiresIntent: true,
    requiresIdempotency: true,
    grant: { kind: "apiScope", key: "subscriptions.manage" },
    request: emptyRequestSchema,
    response: outboundSubscriptionDisableResponseSchema,
    examples: {
      request: {},
      response: {
        subscription: {
          id: "subscription_example",
          connectionId: "conn_example",
          url: "https://example.test/hook",
          eventTypes: ["integration.checked"],
          enabled: false,
          createdAt: 0,
          updatedAt: 0,
          revision: 2,
        },
      },
    },
  },
  {
    id: "apiDeliveries.retry",
    method: "POST",
    path: "/api/v1/api/connections/{id}/outbound-deliveries/{eventId}/retry",
    summary:
      "Explicitly retry a permanently failed outbound delivery with a deliveries.retry credential",
    mutation: true,
    requiresIntent: true,
    requiresIdempotency: true,
    grant: { kind: "apiScope", key: "deliveries.retry" },
    request: emptyRequestSchema,
    response: outboundDeliveryRetryResponseSchema,
    examples: {
      request: {},
      response: { jobId: "job_example", state: "pending" },
    },
  },
  {
    id: "traces.get",
    method: "GET",
    path: "/api/v1/developer/traces/{trace}",
    summary: "Inspect one trace with redacted operations, events and deliveries",
    mutation: false,
    requiresIntent: false,
    requiresIdempotency: false,
    grant: { kind: "ability", key: "developer.inspect" },
    request: emptyRequestSchema,
    response: developerTraceResponseSchema,
    examples: {
      request: {},
      response: { trace: "trace-example", operations: [], events: [], deliveries: [] },
    },
  },
  {
    id: "extensions.preview",
    method: "POST",
    path: "/api/v1/developer/extensions/preview",
    summary: "Preview required access and changes for an extension manifest",
    mutation: false,
    requiresIntent: false,
    requiresIdempotency: false,
    grant: { kind: "ability", key: "developer.inspect" },
    request: extensionCandidateSchema,
    response: extensionPreviewResponseSchema,
    examples: {
      request: {
        manifest: {
          apiMajor: 1,
          key: "example-extension",
          version: "1.0.0",
          displayName: "Example extension",
          scopes: ["content.read"],
          permissions: ["content.read"],
        },
        trust: "untrusted",
      },
      response: {
        compatible: true,
        issues: [],
        requiredScopes: ["content.read"],
        requiredPermissions: ["content.read"],
        changes: {
          currentVersion: null,
          nextVersion: "1.0.0",
          replaces: false,
          declarative: true,
          routeCount: 0,
          jobCount: 0,
        },
        pendingJobs: 0,
      },
    },
  },
  {
    id: "extensions.install",
    method: "POST",
    path: "/api/v1/developer/extensions/install",
    summary: "Install an extension registry entry atomically after preview",
    mutation: true,
    requiresIntent: true,
    requiresIdempotency: true,
    grant: { kind: "ability", key: "developer.inspect" },
    request: extensionCandidateSchema,
    response: extensionResponseSchema,
    examples: {
      request: {
        manifest: {
          apiMajor: 1,
          key: "example-extension",
          version: "1.0.0",
          displayName: "Example extension",
          scopes: ["content.read"],
          permissions: ["content.read"],
        },
        trust: "untrusted",
      },
      response: {
        extension: {
          key: "example-extension",
          version: "1.0.0",
          manifest: {
            apiMajor: 1,
            key: "example-extension",
            version: "1.0.0",
            displayName: "Example extension",
            scopes: ["content.read"],
            permissions: ["content.read"],
          },
          trust: "untrusted",
          state: "installed",
          installedAt: 1730000000000,
          updatedAt: 1730000000000,
          revision: 1,
        },
      },
    },
  },
]);

const OPERATION_CATALOG: readonly DeveloperOperation[] = Object.freeze(
  OPERATION_DEFINITIONS.map((operation) =>
    Object.freeze({
      id: operation.id,
      method: operation.method,
      path: operation.path,
      summary: operation.summary,
      mutation: operation.mutation,
      requiresIntent: operation.requiresIntent,
      requiresIdempotency: operation.requiresIdempotency,
      grant: operation.grant,
      requestSchema: jsonSchema(operation.request, "input"),
      responseSchema: jsonSchema(operation.response, "output"),
      examples: {
        request: operation.examples.request,
        response: operation.examples.response,
        markedAsExample: true as const,
      },
    }),
  ),
);

export function developerOperationsFor(
  allowed: (grant: DeveloperOperationGrant) => boolean,
): DeveloperOperation[] {
  return OPERATION_CATALOG.filter((operation) => allowed(operation.grant));
}

export function developerOperationsResponse(operations: readonly DeveloperOperation[]) {
  return developerOperationsResponseSchema.parse({
    contractVersion: DEVELOPER_CONTRACT_VERSION,
    apiMajor: API_MAJOR,
    operations,
  });
}

export function developerClientScopesAreUnique(scopes: readonly string[]): boolean {
  return new Set(scopes).size === scopes.length;
}

export function evaluateExtensionCandidate(input: {
  manifest: ExtensionManifest;
  trust: ExtensionTrust;
  currentVersion: string | null;
  pendingJobs: number;
}): ExtensionPreviewResponse {
  const issues: ExtensionIssue[] = [];
  const manifest = input.manifest;
  if (manifest.apiMajor !== API_MAJOR) {
    issues.push({
      code: "api_major_incompatible",
      field: "manifest.apiMajor",
      message: `Extension targets API major ${manifest.apiMajor}, but this installation ships API major ${API_MAJOR}.`,
    });
  }
  const seenScopes = new Set<string>();
  manifest.scopes.forEach((scope, index) => {
    if (!EXTENSION_SUPPORTED_SCOPES.includes(scope)) {
      issues.push({
        code: "scope_unsupported",
        field: `manifest.scopes[${index}]`,
        message: `Declared scope ${scope} is not supported by this installation.`,
      });
    }
    if (seenScopes.has(scope)) {
      issues.push({
        code: "scope_duplicate",
        field: `manifest.scopes[${index}]`,
        message: `Declared scope ${scope} is duplicated.`,
      });
    }
    seenScopes.add(scope);
  });
  const seenPermissions = new Set<string>();
  manifest.permissions.forEach((permission, index) => {
    if (seenPermissions.has(permission)) {
      issues.push({
        code: "permission_duplicate",
        field: `manifest.permissions[${index}]`,
        message: `Declared permission ${permission} is duplicated.`,
      });
    }
    seenPermissions.add(permission);
  });
  const routeCount = manifest.routes?.length ?? 0;
  const jobCount = manifest.jobs?.length ?? 0;
  const actionCount = manifest.actions?.length ?? 0;
  const searchCount = manifest.searchRegistrations?.length ?? 0;
  if (
    input.trust === "untrusted" &&
    (routeCount > 0 || jobCount > 0 || actionCount > 0 || searchCount > 0)
  ) {
    const field =
      routeCount > 0
        ? "manifest.routes"
        : jobCount > 0
          ? "manifest.jobs"
          : actionCount > 0
            ? "manifest.actions"
            : "manifest.searchRegistrations";
    issues.push({
      code: "untrusted_executable_claims",
      field,
      message:
        "Untrusted extensions remain declarative and cannot declare routes, jobs, actions or search registrations.",
    });
  }
  const declarative = routeCount === 0 && jobCount === 0 && actionCount === 0 && searchCount === 0;
  return extensionPreviewResponseSchema.parse({
    compatible: issues.length === 0,
    issues,
    requiredScopes: [...manifest.scopes],
    requiredPermissions: [...manifest.permissions],
    changes: {
      currentVersion: input.currentVersion,
      nextVersion: manifest.version,
      replaces: input.currentVersion !== null,
      declarative,
      routeCount,
      jobCount,
    },
    pendingJobs: input.pendingJobs,
  });
}

export function extensionManifestToContract(manifest: Record<string, unknown>) {
  return extensionManifestSchema.parse(manifest);
}

export function extensionToResponse(extension: {
  key: string;
  version: string;
  manifest: Record<string, unknown>;
  trust: string;
  state: string;
  installedAt: number;
  updatedAt: number;
  revision: number;
}) {
  return extensionResponseSchema.parse({
    extension: {
      key: extension.key,
      version: extension.version,
      manifest: extensionManifestToContract(extension.manifest),
      trust: extension.trust,
      state: extension.state,
      installedAt: extension.installedAt,
      updatedAt: extension.updatedAt,
      revision: extension.revision,
    },
  });
}

export function extensionListToResponse(
  extensions: readonly {
    key: string;
    version: string;
    manifest: Record<string, unknown>;
    trust: string;
    state: string;
    installedAt: number;
    updatedAt: number;
    revision: number;
  }[],
) {
  return extensionListResponseSchema.parse({
    extensions: extensions.map((extension) => extensionToResponse(extension).extension),
  });
}

const THIRD_PARTY_CAPABILITY_FIELDS = Object.freeze({
  route: "routes",
  action: "actions",
  search: "searchRegistrations",
  job: "jobs",
} as const);

export function thirdPartyModuleCapabilities(
  manifest: ThirdPartyModuleManifest,
): ThirdPartyCapability[] {
  const capabilities: ThirdPartyCapability[] = [];
  for (const kind of ["route", "action", "search", "job"] as const) {
    const field = THIRD_PARTY_CAPABILITY_FIELDS[kind];
    for (const key of manifest.provides[field] ?? []) {
      capabilities.push({ kind, key });
    }
  }
  return capabilities;
}

export function validateExtensionModuleManifest(
  extension: ExtensionRecord | null,
  manifest: ThirdPartyModuleManifest,
): {
  readonly valid: boolean;
  readonly issues: ThirdPartyModuleIssue[];
  readonly capabilities: ThirdPartyCapability[];
} {
  const issues: ThirdPartyModuleIssue[] = [];
  const capabilities = thirdPartyModuleCapabilities(manifest);
  if (!extension) {
    issues.push({
      code: "extension_missing",
      kind: null,
      key: null,
      field: "extensionKey",
      message: "An installed extension manifest is required before module activation.",
    });
    return { valid: false, issues, capabilities };
  }
  if (extension.key !== manifest.key) {
    issues.push({
      code: "extension_key_mismatch",
      kind: null,
      key: manifest.key,
      field: "manifest.key",
      message: `Module key ${manifest.key} does not match extension ${extension.key}.`,
    });
  }
  if (extension.version !== manifest.version) {
    issues.push({
      code: "extension_version_mismatch",
      kind: null,
      key: manifest.version,
      field: "manifest.version",
      message: `Module version ${manifest.version} does not match installed extension version ${extension.version}.`,
    });
  }
  const parsed = extensionManifestSchema.safeParse(extension.manifest);
  if (!parsed.success) {
    issues.push({
      code: "invalid_extension_manifest",
      kind: null,
      key: null,
      field: "extension.manifest",
      message: "Installed extension manifest failed schema validation.",
    });
    return { valid: false, issues, capabilities };
  }
  const extensionManifest = parsed.data;
  if (extension.trust !== "trusted" && capabilities.length > 0) {
    issues.push({
      code: "untrusted_extension_capabilities",
      kind: null,
      key: extension.key,
      field: "trust",
      message: "Untrusted extensions remain declarative and cannot activate module capabilities.",
    });
  }
  const declared: Record<"route" | "action" | "search" | "job", Set<string>> = {
    route: new Set(extensionManifest.routes ?? []),
    action: new Set(extensionManifest.actions ?? []),
    search: new Set(extensionManifest.searchRegistrations ?? []),
    job: new Set(extensionManifest.jobs ?? []),
  };
  for (const kind of ["route", "action", "search", "job"] as const) {
    const field = THIRD_PARTY_CAPABILITY_FIELDS[kind];
    const list = manifest.provides[field] ?? [];
    const seen = new Set<string>();
    list.forEach((key, index) => {
      const issueField = `manifest.provides.${field}[${index}]`;
      if (seen.has(key)) {
        issues.push({
          code: "duplicate_capability",
          kind,
          key,
          field: issueField,
          message: `Module ${kind} capability ${key} is declared more than once.`,
        });
      }
      seen.add(key);
      if (!declared[kind].has(key)) {
        issues.push({
          code: "undeclared_capability",
          kind,
          key,
          field: issueField,
          message: `Module ${kind} capability ${key} is not declared by extension ${extension.key}.`,
        });
      }
    });
  }
  const seenRequires = new Set<string>();
  for (const [index, requirement] of manifest.requires.entries()) {
    if (requirement.key === manifest.key) {
      issues.push({
        code: "self_requirement",
        kind: null,
        key: requirement.key,
        field: `manifest.requires[${index}]`,
        message: "A module cannot require itself.",
      });
    }
    if (seenRequires.has(requirement.key)) {
      issues.push({
        code: "duplicate_requirement",
        kind: null,
        key: requirement.key,
        field: `manifest.requires[${index}]`,
        message: `Requirement ${requirement.key} is duplicated.`,
      });
    }
    seenRequires.add(requirement.key);
  }
  return { valid: issues.length === 0, issues, capabilities };
}

const SENSITIVE_TRACE_KEY =
  /(password|passwd|secret|token|credential|cookie|authorization|api[_-]?key|email|phone|ssn|body|content|headers|signature|config)/i;
const SENSITIVE_TOKEN_PREFIX = /^(?:sbp_|whsec_|sbp_dev_|Bearer\s)/;

export function redactTraceValue(value: unknown): unknown {
  if (typeof value === "string") {
    return SENSITIVE_TOKEN_PREFIX.test(value) ? "[redacted]" : value;
  }
  if (Array.isArray(value)) return value.map((entry) => redactTraceValue(entry));
  if (value === null || typeof value !== "object") return value;
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_TRACE_KEY.test(key)) {
      result[key] = "[redacted]";
    } else {
      result[key] = redactTraceValue(entry);
    }
  }
  return result;
}

export function redactTraceRecord(value: Record<string, unknown>): Record<string, unknown> {
  const redacted = redactTraceValue(value);
  return redacted !== null && typeof redacted === "object" && !Array.isArray(redacted)
    ? (redacted as Record<string, unknown>)
    : {};
}
