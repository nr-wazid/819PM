import { createHash, timingSafeEqual } from "node:crypto";
import {
  type SetupCheckResponse,
  type SetupOverviewResponse,
  type SetupStep,
  type SetupStepKey,
  setupCheckResponseSchema,
  setupOverviewResponseSchema,
} from "@sbp/contracts";
import type { DomainMapping } from "@sbp/core";
import type { UnitOfWorkContext } from "@sbp/database";
import { buildSiteCandidate } from "./site-build";

const HOSTNAME_PATTERN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function normalizeSetupHostname(raw: string): string | null {
  const normalized = raw.trim().toLowerCase();
  if (!HOSTNAME_PATTERN.test(normalized)) return null;
  return normalized;
}

function domainProofValue(hostname: string, secret: string): string {
  const digest = createHash("sha256")
    .update(`sbp-domain-verify:${hostname}:${secret}`)
    .digest("hex")
    .slice(0, 32);
  return `sbp-domain-verify=${digest}`;
}

export function createDomainChallenge(
  hostname: string,
  secret: string,
): { hostname: string; recordName: string; recordValue: string } {
  return {
    hostname,
    recordName: `_sbp-challenge.${hostname}`,
    recordValue: domainProofValue(hostname, secret),
  };
}

export function verifyDomainChallenge(
  hostname: string,
  recordValue: string,
  secret: string,
): boolean {
  const expected = domainProofValue(hostname, secret);
  const actualBuffer = Buffer.from(recordValue, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  if (actualBuffer.length !== expectedBuffer.length) return false;
  return timingSafeEqual(actualBuffer, expectedBuffer);
}

export function siteAddressFromDomains(appUrl: string, domains: readonly DomainMapping[]): string {
  const sorted = [...domains].sort((a, b) => a.verifiedAt - b.verifiedAt);
  const first = sorted[0];
  return first ? `https://${first.hostname}` : appUrl;
}

function skippedStepsOf(completed: Readonly<Record<string, unknown>>): string[] {
  const skipped = completed.skipped;
  if (!Array.isArray(skipped)) return [];
  return skipped.filter((entry): entry is string => typeof entry === "string");
}

async function deriveSetupOverview(
  tx: UnitOfWorkContext,
  input: { appUrl: string },
): Promise<SetupOverviewResponse> {
  const setup = await tx.setup.getSingleton();
  const installation = await tx.installations.getSingleton();
  const snapshot = await tx.policy.getSnapshot();
  const business = await tx.business.getBusiness();
  const brand = await tx.brand.getPublishedRevision();
  const designs = await tx.studio.listDesigns();
  const modules = await tx.modules.list();
  const connections = await tx.integrations.listConnections();
  const live = await tx.site.getLive();
  let release: Awaited<ReturnType<UnitOfWorkContext["site"]["getRelease"]>> = null;
  let activeManifestPages = 0;
  if (live.releaseId) {
    release = await tx.site.getRelease(live.releaseId);
    if (release?.state === "active") {
      const rawManifest = await tx.site.getReleaseManifest(live.releaseId);
      const manifest = rawManifest?.pages;
      if (Array.isArray(manifest)) activeManifestPages = manifest.length;
    }
  }
  const presetRecord =
    setup.presetKey !== null && setup.presetNumber !== null
      ? await tx.presets.getPreset(setup.presetKey, setup.presetNumber)
      : null;
  const previewCheck = await tx.setup.getCheck("preview");
  const skipped = skippedStepsOf(setup.completed);
  const maxDesignUpdatedAt = designs.reduce((max, design) => Math.max(max, design.updatedAt), 0);
  const liveActive =
    live.releaseId !== null && release?.state === "active" && activeManifestPages > 0;

  const makeStep = (input: {
    key: SetupStepKey;
    label: string;
    required: boolean;
    complete: boolean;
    why: string;
    fix: string;
    href: string | null;
  }): SetupStep => ({
    key: input.key,
    label: input.label,
    required: input.required,
    status:
      !input.required && skipped.includes(input.key)
        ? "skipped"
        : input.complete
          ? "complete"
          : "pending",
    why: input.why,
    fix: input.fix,
    href: input.href,
  });

  const identityComplete =
    installation !== null &&
    snapshot.grants.length > 0 &&
    snapshot.rules.some((rule) => rule.ability === "installation.manage");
  const presetComplete =
    setup.presetKey !== null && setup.presetNumber !== null && presetRecord !== null;
  const profileComplete = business !== null;
  const brandComplete = brand !== null;
  const pagesComplete = designs.some((design) => design.headRevisionId !== null);
  const servicesComplete = modules.some(
    (entry) =>
      !["core", "identity", "authorization", "security"].includes(entry.key) &&
      entry.activation.state === "active",
  );
  const connectionsComplete = connections.length > 0 || skipped.includes("connections");
  const previewComplete =
    previewCheck?.status === "passed" && previewCheck.observed >= maxDesignUpdatedAt;
  const releaseComplete = liveActive;

  const steps: SetupStep[] = [
    makeStep({
      key: "identity",
      label: "Owner identity",
      required: true,
      complete: identityComplete,
      why: "Only the claimed owner account can finish installation setup.",
      fix: "Sign in with the owner account that claimed this installation.",
      href: "/sign-in",
    }),
    makeStep({
      key: "preset",
      label: "Industry preset",
      required: true,
      complete: presetComplete,
      why: "A preset prepares relevant draft pages, copy and defaults without paid services.",
      fix: "Choose and apply a preset.",
      href: "/admin/presets",
    }),
    makeStep({
      key: "profile",
      label: "Business profile",
      required: true,
      complete: profileComplete,
      why: "Public pages and structured data need the real business name and contact.",
      fix: "Save the business profile.",
      href: "/admin/business",
    }),
    makeStep({
      key: "brand",
      label: "Published brand",
      required: true,
      complete: brandComplete,
      why: "Published pages use the current brand tokens and logo.",
      fix: "Create and publish a brand revision.",
      href: "/admin/brand",
    }),
    makeStep({
      key: "pages",
      label: "Draft pages",
      required: true,
      complete: pagesComplete,
      why: "At least one draft page is needed before previewing and publishing.",
      fix: "Apply a preset or create a draft page in Studio.",
      href: "/admin/studio",
    }),
    makeStep({
      key: "services",
      label: "Enabled services",
      required: false,
      complete: servicesComplete,
      why: "Optional services can be enabled when the business needs them.",
      fix: "Enable optional services in Modules or skip this optional step.",
      href: "/admin/modules",
    }),
    makeStep({
      key: "connections",
      label: "External connections",
      required: false,
      complete: connectionsComplete,
      why: "Mail, payments and other providers are optional and never required to publish a page.",
      fix: "Connect a provider or skip this optional step.",
      href: "/admin/integrations",
    }),
    makeStep({
      key: "preview",
      label: "Preview check",
      required: true,
      complete: previewComplete,
      why: "Preview confirms draft pages resolve with current layout, localized paths and assets.",
      fix: "Run the preview check after pages and localized paths are ready.",
      href: "/admin/site",
    }),
    makeStep({
      key: "release",
      label: "Live release",
      required: true,
      complete: releaseComplete,
      why: "Setup completes only after an active release is actually serving pages.",
      fix: "Release the draft Studio revisions and publish a website release.",
      href: "/admin/site",
    }),
  ];
  const blocking = steps
    .filter((step) => step.required && step.status === "pending")
    .map((step) => ({
      step: step.key,
      severity: "blocking" as const,
      why: step.why,
      fix: step.fix,
      href: step.href,
    }));
  const warnings = steps
    .filter((step) => !step.required && step.status === "pending")
    .map((step) => ({
      step: step.key,
      severity: "warning" as const,
      why: step.why,
      fix: step.fix,
      href: step.href,
    }));
  const next = steps.find((step) => step.required && step.status === "pending") ?? null;
  const domains = installation
    ? installation.domainMappings.map((mapping) => ({
        hostname: mapping.hostname,
        verifiedAt: mapping.verifiedAt,
      }))
    : [];
  const completedAt =
    typeof setup.completed.completedAt === "number" ? setup.completed.completedAt : null;
  return setupOverviewResponseSchema.parse({
    setup: {
      presetKey: setup.presetKey,
      presetNumber: setup.presetNumber,
      step: next?.key ?? "complete",
      version: setup.version,
      completed: blocking.length === 0 && liveActive,
      completedAt,
    },
    steps,
    next,
    blocking,
    warnings,
    domains,
    siteAddress: siteAddressFromDomains(input.appUrl, installation?.domainMappings ?? []),
    live: {
      active: liveActive,
      releaseId: live.releaseId,
      generation: live.generation,
    },
  });
}

export async function buildSetupOverview(
  tx: UnitOfWorkContext,
  input: { appUrl: string },
): Promise<SetupOverviewResponse> {
  return deriveSetupOverview(tx, input);
}

export async function runSetupCheck(
  tx: UnitOfWorkContext,
  input: { target: string; appUrl: string; at: number },
): Promise<SetupCheckResponse> {
  const target = input.target;
  if (target === "preview") {
    const designs = await tx.studio.listDesigns();
    const revisionIds = [
      ...new Set(
        designs
          .map((design) => design.headRevisionId)
          .filter((revisionId): revisionId is string => revisionId !== null),
      ),
    ];
    let failureMessage: string | null = null;
    if (revisionIds.length === 0) {
      failureMessage = "No draft page exists to preview.";
    } else {
      const candidate = await buildSiteCandidate(tx, {
        revisionIds,
        liveManifest: null,
        allowUnreleased: true,
      });
      if (!candidate.ok) {
        failureMessage = `${candidate.failure.code}: ${candidate.failure.message}`;
      }
    }
    await tx.setup.upsertCheck({
      key: "preview",
      observed: input.at,
      status: failureMessage ? "blocked" : "passed",
      reason: failureMessage,
      target: "preview",
      at: input.at,
    });
    const overview = await deriveSetupOverview(tx, { appUrl: input.appUrl });
    let blocking = overview.blocking.filter((issue) => issue.step === "preview");
    const warnings = overview.warnings.filter((issue) => issue.step === "preview");
    if (failureMessage) {
      blocking =
        blocking.length > 0
          ? blocking.map((issue) => ({
              ...issue,
              why: `Preview failed: ${failureMessage}`,
            }))
          : [
              {
                step: "preview",
                severity: "blocking",
                why: `Preview failed: ${failureMessage}`,
                fix: "Fix draft paths, layouts, collections or assets, then run preview again.",
                href: "/admin/site",
              },
            ];
    }
    return setupCheckResponseSchema.parse({
      blocking,
      warnings,
      next: overview.next,
    });
  }
  const overview = await deriveSetupOverview(tx, { appUrl: input.appUrl });
  const stepKeys = new Set(overview.steps.map((step) => step.key));
  let blocking = overview.blocking;
  let warnings = overview.warnings;
  if (target !== "publish" && target !== "all" && stepKeys.has(target as SetupStepKey)) {
    blocking = overview.blocking.filter((issue) => issue.step === target);
    warnings = overview.warnings.filter((issue) => issue.step === target);
  }
  const status = blocking.length > 0 ? "blocked" : warnings.length > 0 ? "warning" : "passed";
  const reason = blocking[0]?.why ?? warnings[0]?.why ?? null;
  await tx.setup.upsertCheck({
    key: target,
    observed: input.at,
    status,
    reason,
    target,
    at: input.at,
  });
  return setupCheckResponseSchema.parse({
    blocking,
    warnings,
    next: overview.next,
  });
}

export async function skipSetupStep(
  tx: UnitOfWorkContext,
  input: { step: SetupStepKey; appUrl: string; at: number },
): Promise<
  | { status: "required" }
  | {
      status: "ok";
      skippedStep: SetupStep;
      overview: SetupOverviewResponse;
    }
> {
  const setup = await tx.setup.getSingleton();
  const overview = await deriveSetupOverview(tx, { appUrl: input.appUrl });
  const step = overview.steps.find((entry) => entry.key === input.step);
  if (!step) return { status: "required" };
  if (step.required) return { status: "required" };
  const skipped = skippedStepsOf(setup.completed);
  if (!skipped.includes(input.step)) skipped.push(input.step);
  const completed = { ...setup.completed, skipped };
  await tx.setup.update({
    step: overview.next?.key ?? "complete",
    completed,
    version: setup.version,
    updatedAt: input.at,
  });
  const updated = await deriveSetupOverview(tx, { appUrl: input.appUrl });
  return {
    status: "ok",
    skippedStep: updated.steps.find((entry) => entry.key === input.step) ?? step,
    overview: updated,
  };
}

export async function evaluateSetupCompletion(
  tx: UnitOfWorkContext,
  input: {
    appUrl: string;
    at: number;
    traceId: string;
    actorKey: string;
    releaseId: string;
  },
): Promise<{ completed: boolean; version?: number }> {
  const overview = await deriveSetupOverview(tx, { appUrl: input.appUrl });
  if (!overview.live.active || overview.blocking.length > 0) {
    return { completed: false };
  }
  const setup = await tx.setup.getSingleton();
  if (typeof setup.completed.completedAt === "number") {
    return { completed: false };
  }
  const version = setup.version + 1;
  await tx.setup.update({
    step: "complete",
    completed: {
      ...setup.completed,
      completedAt: input.at,
      releaseId: input.releaseId,
    },
    version,
    updatedAt: input.at,
  });
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "setup.completed",
    targetKey: "setup:singleton",
    outcome: "success",
    change: { releaseId: input.releaseId, version },
    trace: input.traceId,
    at: input.at,
  });
  await tx.outbox.append({
    aggregateType: "setup",
    aggregateId: "singleton",
    streamSequence: version,
    eventType: "setup.completed",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: { releaseId: input.releaseId },
    availableAt: input.at,
  });
  return { completed: true, version };
}
