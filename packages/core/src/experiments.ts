import { createHash } from "node:crypto";

export const EXPERIMENT_KINDS = ["page", "headline", "form", "offer"] as const;
export type ExperimentKind = (typeof EXPERIMENT_KINDS)[number];
export const EXPERIMENT_STATES = ["draft", "running", "ended"] as const;
export type ExperimentState = (typeof EXPERIMENT_STATES)[number];
export const EXPERIMENT_GOALS = [
  "form_submission",
  "booking_confirmed",
  "offer_redeemed",
  "funnel_completed",
] as const;
export type ExperimentGoal = (typeof EXPERIMENT_GOALS)[number];

export interface ExperimentVariant {
  readonly key: string;
  readonly label: string;
  readonly content: {
    readonly title: string;
    readonly body?: string;
    readonly ctaLabel?: string;
  };
  readonly formId?: string;
  readonly offerId?: string;
  readonly creativeId?: string;
  readonly designRevisionId?: string;
}
export interface ExperimentWeight {
  readonly key: string;
  readonly weightBps: number;
}

export function validateExperimentWeights(
  variants: readonly ExperimentVariant[],
  weights: readonly ExperimentWeight[],
):
  | { readonly ok: true; readonly weights: readonly ExperimentWeight[] }
  | { readonly ok: false; readonly message: string } {
  const variantKeys = new Set(variants.map((variant) => variant.key));
  if (variants.length < 2 || variants.length > 10) {
    return { ok: false, message: "Experiments require between 2 and 10 variants." };
  }
  if (weights.length !== variants.length) {
    return { ok: false, message: "Provide one weight per configured variant." };
  }
  const seen = new Set<string>();
  let total = 0;
  const normalized: ExperimentWeight[] = [];
  for (const weight of weights) {
    if (!variantKeys.has(weight.key)) {
      return { ok: false, message: `Weight references unknown variant ${weight.key}.` };
    }
    if (seen.has(weight.key))
      return { ok: false, message: `Variant ${weight.key} weight is duplicated.` };
    if (!Number.isInteger(weight.weightBps) || weight.weightBps < 0 || weight.weightBps > 10_000) {
      return {
        ok: false,
        message: "Each weight must be an integer between 0 and 10000 basis points.",
      };
    }
    seen.add(weight.key);
    total += weight.weightBps;
    normalized.push({ key: weight.key, weightBps: weight.weightBps });
  }
  for (const key of variantKeys) {
    if (!seen.has(key)) return { ok: false, message: `Variant ${key} is missing a weight.` };
  }
  if (total !== 10_000) {
    return { ok: false, message: "Variant weights must total exactly 10000 basis points." };
  }
  return { ok: true, weights: normalized };
}

export function experimentBucket(experimentId: string, subjectKey: string): number {
  const digest = createHash("sha256").update(`${experimentId}|${subjectKey}`).digest("hex");
  const value = BigInt(`0x${digest.slice(0, 16)}`) % 10_000n;
  return Number(value);
}

export function selectExperimentVariant(input: {
  readonly experimentId: string;
  readonly subjectKey: string;
  readonly variants: readonly ExperimentVariant[];
  readonly weights: readonly ExperimentWeight[];
  readonly controlKey: string;
}): ExperimentVariant {
  const bucket = experimentBucket(input.experimentId, input.subjectKey);
  const control =
    input.variants.find((variant) => variant.key === input.controlKey) ?? input.variants[0];
  if (!control) throw new Error("Experiment has no variants");
  const weightByKey = new Map(input.weights.map((entry) => [entry.key, entry.weightBps]));
  let cumulative = 0;
  for (const variant of input.variants) {
    const weight = weightByKey.get(variant.key) ?? 0;
    cumulative += weight;
    if (weight > 0 && bucket < cumulative) return variant;
  }
  return control;
}

export function experimentWindowActive(
  experiment: {
    readonly state: ExperimentState;
    readonly startAt: number | null;
    readonly endAt: number | null;
  },
  now: number,
): boolean {
  return (
    experiment.state === "running" &&
    experiment.startAt !== null &&
    experiment.endAt !== null &&
    now >= experiment.startAt &&
    now < experiment.endAt
  );
}

export function conversionWithinWindow(input: {
  readonly exposedAt: number | null;
  readonly conversionWindowMs: number | null;
  readonly now: number;
}):
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_exposed" | "window_expired" } {
  if (input.exposedAt === null) return { ok: false, reason: "not_exposed" };
  if (input.conversionWindowMs === null) return { ok: false, reason: "window_expired" };
  if (input.now < input.exposedAt) return { ok: false, reason: "not_exposed" };
  if (input.now > input.exposedAt + input.conversionWindowMs) {
    return { ok: false, reason: "window_expired" };
  }
  return { ok: true };
}

export function experimentRateBps(part: number, total: number): number | null {
  if (total <= 0 || !Number.isFinite(part) || !Number.isFinite(total)) return null;
  return Math.max(0, Math.min(10_000, Math.round((part * 10_000) / total)));
}

export function validateExperimentVariantKeys(
  variants: readonly { readonly key: string }[],
  controlKey: string,
): { readonly ok: true } | { readonly ok: false; readonly message: string } {
  if (variants.length < 2 || variants.length > 10) {
    return { ok: false, message: "Experiments require between 2 and 10 variants." };
  }
  const keys = new Set<string>();
  for (const variant of variants) {
    if (!/^[a-z][a-z0-9_-]{0,79}$/.test(variant.key)) {
      return {
        ok: false,
        message: "Variant keys must use lowercase letters, digits, underscores or hyphens.",
      };
    }
    if (keys.has(variant.key))
      return { ok: false, message: `Variant key ${variant.key} is duplicated.` };
    keys.add(variant.key);
  }
  if (!keys.has(controlKey)) {
    return { ok: false, message: "controlKey must reference a configured variant." };
  }
  return { ok: true };
}
