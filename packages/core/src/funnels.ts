import { normalizeSitePath } from "./site";

export const FUNNEL_STEP_KINDS = ["page", "form_submission", "booking", "confirmation"] as const;
export type FunnelStepKind = (typeof FUNNEL_STEP_KINDS)[number];
export const FUNNEL_JOURNEY_STATES = ["active", "completed", "abandoned"] as const;
export type FunnelJourneyState = (typeof FUNNEL_JOURNEY_STATES)[number];

export interface FunnelStep {
  readonly key: string;
  readonly label: string;
  readonly kind: FunnelStepKind;
  readonly source: string;
  readonly optional: boolean;
  readonly next: readonly string[];
}
export interface FunnelDefinition {
  readonly steps: readonly FunnelStep[];
  readonly entryKey: string;
  readonly goal: string;
  readonly inactivityMin: number;
}
export type FunnelDefinitionValidation =
  | { readonly ok: true; readonly definition: FunnelDefinition }
  | { readonly ok: false; readonly errors: readonly string[] };

const STEP_KEY = /^[a-z][a-z0-9_-]{0,79}$/;
const FORM_KEY = /^[a-z][a-z0-9_-]{1,63}$/;
const CORRELATION = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,119}$/;

export function validateFunnelDefinition(input: {
  readonly steps: readonly {
    readonly key: string;
    readonly label: string;
    readonly kind: FunnelStepKind;
    readonly source: string;
    readonly optional?: boolean;
    readonly next?: readonly string[];
  }[];
  readonly goal: string;
  readonly inactivityMin: number;
}): FunnelDefinitionValidation {
  const errors: string[] = [];
  if (input.steps.length < 2) errors.push("A funnel requires at least two steps.");
  if (input.steps.length > 30) errors.push("A funnel may contain at most 30 steps.");
  if (
    !Number.isInteger(input.inactivityMin) ||
    input.inactivityMin < 1 ||
    input.inactivityMin > 10_080
  ) {
    errors.push("inactivityMin must be an integer between 1 and 10080.");
  }
  const stepMap = new Map<string, FunnelStep>();
  input.steps.forEach((step, index) => {
    if (!STEP_KEY.test(step.key)) {
      errors.push(
        `steps[${index}].key must use lowercase letters, digits, underscores or hyphens.`,
      );
    }
    if (stepMap.has(step.key)) errors.push(`Step ${step.key} is duplicated.`);
    if (step.label.trim().length === 0 || step.label.length > 160) {
      errors.push(`Step ${step.key} requires a label up to 160 characters.`);
    }
    if (!FUNNEL_STEP_KINDS.includes(step.kind)) {
      errors.push(`Step ${step.key} has an unsupported kind.`);
    }
    let source = step.source.trim();
    if (step.kind === "page") {
      const normalized = normalizeSitePath(source);
      if (normalized === null)
        errors.push(`Step ${step.key} page source must be a valid site path.`);
      else source = normalized;
    } else if (step.kind === "form_submission") {
      if (!FORM_KEY.test(source)) errors.push(`Step ${step.key} form source must be a form key.`);
    } else {
      if (source.length === 0 || source.length > 120) {
        errors.push(`Step ${step.key} must reference a service ID or *.`);
      }
    }
    const next =
      step.next === undefined
        ? index + 1 < input.steps.length
          ? [input.steps[index + 1]?.key ?? ""]
          : []
        : [...step.next];
    if (new Set(next).size !== next.length) {
      errors.push(`Step ${step.key} has duplicate transitions.`);
    }
    stepMap.set(step.key, {
      key: step.key,
      label: step.label.trim(),
      kind: step.kind,
      source,
      optional: step.optional === true,
      next,
    });
  });
  for (const step of stepMap.values()) {
    for (const target of step.next) {
      if (!stepMap.has(target))
        errors.push(`Step ${step.key} transitions to missing step ${target}.`);
      if (target === step.key) errors.push(`Step ${step.key} cannot transition to itself.`);
    }
  }
  const goal = input.goal.trim();
  if (!stepMap.has(goal)) errors.push(`Goal step ${goal} does not exist.`);
  const goalStep = stepMap.get(goal);
  if (goalStep && goalStep.next.length > 0) {
    errors.push("The goal step must be terminal.");
  }
  const entryKey = input.steps[0]?.key ?? "";
  const entryStep = stepMap.get(entryKey);
  if (entryStep?.optional) errors.push("The entry step cannot be optional.");
  if (goalStep?.optional) errors.push("The goal step cannot be optional.");
  // Cycle detection and reachability.
  const visiting = new Set<string>();
  const visited = new Set<string>();
  let cycle = false;
  const visit = (key: string) => {
    if (visiting.has(key)) {
      cycle = true;
      return;
    }
    if (visited.has(key)) return;
    visiting.add(key);
    for (const next of stepMap.get(key)?.next ?? []) visit(next);
    visiting.delete(key);
    visited.add(key);
  };
  visit(entryKey);
  if (cycle) errors.push("Funnel transitions contain a cycle.");
  const forward = new Set<string>();
  const stack = [entryKey];
  while (stack.length > 0) {
    const key = stack.pop();
    if (key === undefined || forward.has(key)) continue;
    forward.add(key);
    for (const next of stepMap.get(key)?.next ?? []) stack.push(next);
  }
  for (const step of stepMap.values()) {
    if (!forward.has(step.key)) errors.push(`Step ${step.key} is not reachable from the entry.`);
  }
  if (!forward.has(goal)) errors.push("The goal is not reachable from the entry.");
  const canReachGoal = (key: string, seen: Set<string>): boolean => {
    if (key === goal) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return (stepMap.get(key)?.next ?? []).some((next) => canReachGoal(next, seen));
  };
  for (const step of stepMap.values()) {
    if (!canReachGoal(step.key, new Set())) {
      errors.push(`Step ${step.key} is a dead end that cannot reach ${goal}.`);
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    definition: {
      steps: input.steps.map((step) => stepMap.get(step.key) as FunnelStep),
      entryKey,
      goal,
      inactivityMin: input.inactivityMin,
    },
  };
}

export function normalizeFunnelCorrelation(raw: string): string | null {
  const correlation = raw.trim();
  return CORRELATION.test(correlation) ? correlation : null;
}

export function evaluateFunnelProgress(
  definition: FunnelDefinition,
  reachedKeys: ReadonlySet<string>,
): {
  readonly completed: boolean;
  readonly visitedKeys: readonly string[];
  readonly skippedOptional: readonly string[];
  readonly onPathReached: readonly string[];
} {
  const stepMap = new Map(definition.steps.map((step) => [step.key, step]));
  const visited = new Set<string>();
  const onPathReached = new Set<string>();
  if (reachedKeys.has(definition.entryKey)) {
    const queue = [definition.entryKey];
    while (queue.length > 0) {
      const key = queue.shift();
      if (key === undefined || visited.has(key)) continue;
      visited.add(key);
      if (reachedKeys.has(key)) onPathReached.add(key);
      const step = stepMap.get(key);
      if (!step) continue;
      for (const next of step.next) {
        if (visited.has(next)) continue;
        const nextStep = stepMap.get(next);
        if (reachedKeys.has(next) || nextStep?.optional === true) queue.push(next);
      }
    }
  }
  return {
    completed: visited.has(definition.goal) && reachedKeys.has(definition.goal),
    visitedKeys: [...visited],
    skippedOptional: [...visited].filter(
      (key) => stepMap.get(key)?.optional === true && !reachedKeys.has(key),
    ),
    onPathReached: [...onPathReached],
  };
}

export function funnelRateBps(part: number, total: number): number | null {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return null;
  return Math.max(0, Math.min(10_000, Math.round((part * 10_000) / total)));
}
