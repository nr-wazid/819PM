export const INTERACTIVE_UNITS = [
  "scalar",
  "score",
  "currency_minor",
  "duration_min",
  "length_cm",
  "weight_kg",
] as const;
export type InteractiveUnit = (typeof INTERACTIVE_UNITS)[number];

export const INTERACTIVE_ROUNDING_MODES = ["half_up", "half_even", "down"] as const;
export type InteractiveRoundingMode = (typeof INTERACTIVE_ROUNDING_MODES)[number];

export interface InteractiveFormField {
  readonly id: string;
  readonly key: string;
  readonly type: "short_text" | "long_text" | "email" | "phone" | "select" | "checkbox";
  readonly options?: readonly { readonly value: string; readonly label: string }[];
}
export interface InteractiveInputDefinition {
  readonly key: string;
  readonly fieldKey: string;
  readonly type: "number" | "integer" | "boolean" | "choice";
  readonly unit: InteractiveUnit;
  readonly required?: boolean;
  readonly trueValue?: number;
  readonly falseValue?: number;
  readonly choiceValues?: Readonly<Record<string, number>>;
}
export type InteractiveExpression =
  | { readonly op: "input"; readonly key: string }
  | { readonly op: "const"; readonly value: number; readonly unit?: InteractiveUnit }
  | {
      readonly op: "add" | "sub" | "mul" | "div";
      readonly left: InteractiveExpression;
      readonly right: InteractiveExpression;
    }
  | { readonly op: "sum" | "mean"; readonly inputs: readonly string[] }
  | { readonly op: "neg"; readonly value: InteractiveExpression }
  | {
      readonly op: "clamp";
      readonly value: InteractiveExpression;
      readonly min: number;
      readonly max: number;
    };
export interface InteractiveReasonDefinition {
  readonly key: string;
  readonly label: string;
  readonly expression: InteractiveExpression;
  readonly skipWhenUnanswered?: boolean;
}
export interface InteractiveRulesDefinition {
  readonly precision: number;
  readonly rounding: InteractiveRoundingMode;
  readonly scoreUnit: InteractiveUnit;
  readonly inputs: readonly InteractiveInputDefinition[];
  readonly score: InteractiveExpression;
  readonly reasons?: readonly InteractiveReasonDefinition[];
}
export interface InteractiveBandDefinition {
  readonly key: string;
  readonly label: string;
  readonly summary: string;
  readonly min?: number | null;
  readonly max?: number | null;
  readonly minInclusive?: boolean;
  readonly maxInclusive?: boolean;
  readonly nextStep?: string;
  readonly routeToHuman?: boolean;
}
export interface InteractiveSurveyMetricDefinition {
  readonly key: string;
  readonly label?: string;
  readonly scaleMin: number;
  readonly scaleMax: number;
}
export interface InteractiveOutputsDefinition {
  readonly bands: readonly InteractiveBandDefinition[];
  readonly assumptions?: readonly string[];
  readonly nextStep?: string;
  readonly indicative?: boolean;
  readonly saveOnSubmission?: boolean;
  readonly currency?: string;
  readonly survey?: {
    readonly satisfaction?: InteractiveSurveyMetricDefinition;
    readonly recommendation?: InteractiveSurveyMetricDefinition;
  };
  readonly m16SummaryFields?: readonly string[];
}

export interface InteractiveEvaluationResult {
  readonly band: { readonly key: string; readonly label: string; readonly summary: string };
  readonly score: number | null;
  readonly scoreFormatted: string | null;
  readonly scoreUnit: InteractiveUnit;
  readonly currency: string | null;
  readonly precision: number;
  readonly rounding: InteractiveRoundingMode;
  readonly scoreDisplay: string | null;
  readonly reasons: readonly {
    readonly key: string;
    readonly label: string;
    readonly value: number;
    readonly formatted: string;
    readonly unit: InteractiveUnit;
  }[];
  readonly assumptions: readonly string[];
  readonly nextStep: string;
  readonly indicative: boolean;
  readonly routeToHuman: boolean;
}
export interface InteractiveEvaluationIssue {
  readonly fieldKey?: string;
  readonly message: string;
}
export type InteractiveEvaluation =
  | { readonly ok: true; readonly result: InteractiveEvaluationResult }
  | {
      readonly ok: false;
      readonly errors: readonly InteractiveEvaluationIssue[];
      readonly message: string;
    };
export type InteractiveValidationResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly issues: readonly { readonly path: string; readonly message: string }[];
    };

interface Frac {
  readonly n: bigint;
  readonly d: bigint;
}
function absBig(value: bigint): bigint {
  return value < 0n ? -value : value;
}
function gcd(left: bigint, right: bigint): bigint {
  let a = absBig(left);
  let b = absBig(right);
  while (b !== 0n) {
    const next = a % b;
    a = b;
    b = next;
  }
  return a === 0n ? 1n : a;
}
function makeFrac(numerator: bigint, denominator: bigint): Frac {
  if (denominator === 0n) throw new Error("Division by zero");
  let n = numerator;
  let d = denominator;
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const divisor = gcd(n, d);
  return { n: n / divisor, d: d / divisor };
}
function parseDecimal(value: number | string): Frac | null {
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  const raw = String(value).trim();
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(raw);
  if (!match) return null;
  const sign = match[1] === "-" ? -1n : 1n;
  const whole = match[2] ?? "0";
  const fraction = match[3] ?? "";
  const exponent = Number(match[4] ?? "0");
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 30) return null;
  const digits = `${whole}${fraction}`;
  if (digits.length > 40) return null;
  const baseScale = fraction.length - exponent;
  const integer = BigInt(digits) * sign;
  if (baseScale >= 0) return makeFrac(integer, 10n ** BigInt(baseScale));
  return makeFrac(integer * 10n ** BigInt(-baseScale), 1n);
}
function addFrac(left: Frac, right: Frac): Frac {
  return makeFrac(left.n * right.d + right.n * left.d, left.d * right.d);
}
function subFrac(left: Frac, right: Frac): Frac {
  return makeFrac(left.n * right.d - right.n * left.d, left.d * right.d);
}
function mulFrac(left: Frac, right: Frac): Frac {
  return makeFrac(left.n * right.n, left.d * right.d);
}
function divFrac(left: Frac, right: Frac): Frac {
  if (right.n === 0n) throw new Error("Division by zero");
  return makeFrac(left.n * right.d, left.d * right.n);
}
function compareFrac(left: Frac, right: Frac): number {
  const diff = left.n * right.d - right.n * left.d;
  return diff < 0n ? -1 : diff > 0n ? 1 : 0;
}
function roundScaled(value: Frac, precision: number, mode: InteractiveRoundingMode): bigint {
  const scale = 10n ** BigInt(precision);
  const numerator = value.n * scale;
  const denominator = value.d;
  const negative = numerator < 0n;
  const absNumerator = negative ? -numerator : numerator;
  let quotient = absNumerator / denominator;
  const remainder = absNumerator % denominator;
  if (mode === "half_up") {
    if (remainder * 2n >= denominator) quotient += 1n;
  } else if (mode === "half_even") {
    const doubled = remainder * 2n;
    if (doubled > denominator || (doubled === denominator && quotient % 2n !== 0n)) {
      quotient += 1n;
    }
  }
  return negative ? -quotient : quotient;
}
function formatScaled(scaled: bigint, precision: number): string {
  const negative = scaled < 0n;
  const digits = absBig(scaled)
    .toString()
    .padStart(precision + 1, "0");
  if (precision === 0) return `${negative && scaled !== 0n ? "-" : ""}${digits}`;
  const whole = digits.slice(0, digits.length - precision);
  const fraction = digits.slice(digits.length - precision);
  return `${negative && scaled !== 0n ? "-" : ""}${whole}.${fraction}`;
}
interface RoundedValue {
  readonly frac: Frac;
  readonly number: number;
  readonly formatted: string;
}
function roundValue(value: Frac, precision: number, mode: InteractiveRoundingMode): RoundedValue {
  const scaled = roundScaled(value, precision, mode);
  const formatted = formatScaled(scaled, precision);
  const number = Number(formatted);
  return {
    frac: makeFrac(scaled, 10n ** BigInt(precision)),
    number: Number.isFinite(number) ? number : 0,
    formatted,
  };
}

interface EvalContext {
  readonly inputs: ReadonlyMap<string, { readonly frac: Frac; readonly unit: InteractiveUnit }>;
  readonly missingInputs: ReadonlySet<string>;
  readonly inputDefs: ReadonlyMap<string, InteractiveInputDefinition>;
}
type EvalOutcome =
  | { readonly ok: true; readonly frac: Frac; readonly unit: InteractiveUnit }
  | { readonly ok: false; readonly error: InteractiveEvaluationIssue };

function collectInputKeys(expression: InteractiveExpression, target: Set<string>): void {
  switch (expression.op) {
    case "input":
      target.add(expression.key);
      return;
    case "const":
      return;
    case "neg":
      collectInputKeys(expression.value, target);
      return;
    case "clamp":
      collectInputKeys(expression.value, target);
      return;
    case "sum":
    case "mean":
      for (const key of expression.inputs) target.add(key);
      return;
    case "add":
    case "sub":
    case "mul":
    case "div":
      collectInputKeys(expression.left, target);
      collectInputKeys(expression.right, target);
      return;
  }
}
function fieldRef(ctx: EvalContext, expression: InteractiveExpression): string | undefined {
  const keys = new Set<string>();
  collectInputKeys(expression, keys);
  for (const key of keys) {
    const def = ctx.inputDefs.get(key);
    if (def) return def.fieldKey;
  }
  return undefined;
}
function failIssue(fieldKey: string | undefined, message: string): EvalOutcome {
  return { ok: false, error: { ...(fieldKey ? { fieldKey } : {}), message } };
}
function evalExpression(expression: InteractiveExpression, ctx: EvalContext): EvalOutcome {
  switch (expression.op) {
    case "input": {
      const def = ctx.inputDefs.get(expression.key);
      const value = ctx.inputs.get(expression.key);
      if (def && value) return { ok: true, frac: value.frac, unit: value.unit };
      if (def && def.required === false && ctx.missingInputs.has(expression.key)) {
        return { ok: true, frac: makeFrac(0n, 1n), unit: def.unit };
      }
      return failIssue(def?.fieldKey, `Input ${expression.key} is missing.`);
    }
    case "sum":
    case "mean": {
      let total: Frac | null = null;
      let count = 0;
      let unit: InteractiveUnit | undefined;
      for (const key of expression.inputs) {
        const def = ctx.inputDefs.get(key);
        if (!def) return failIssue(undefined, `Input ${key} is missing.`);
        if (ctx.missingInputs.has(key)) continue;
        const value = ctx.inputs.get(key);
        if (!value) return failIssue(def.fieldKey, `Input ${key} is missing.`);
        if (unit === undefined) unit = value.unit;
        if (unit !== value.unit) {
          return failIssue(
            def.fieldKey,
            `Unit mismatch: cannot aggregate ${unit} with ${value.unit}.`,
          );
        }
        total = total === null ? value.frac : addFrac(total, value.frac);
        count += 1;
      }
      if (total === null || unit === undefined || count === 0) {
        return failIssue(undefined, "At least one answered input is required.");
      }
      if (expression.op === "sum") return { ok: true, frac: total, unit };
      return { ok: true, frac: divFrac(total, makeFrac(BigInt(count), 1n)), unit };
    }
    case "const": {
      const parsed = parseDecimal(expression.value);
      if (!parsed) return failIssue(undefined, "Constant must be a finite decimal number.");
      return { ok: true, frac: parsed, unit: expression.unit ?? "scalar" };
    }
    case "neg": {
      const inner = evalExpression(expression.value, ctx);
      if (!inner.ok) return inner;
      return { ok: true, frac: makeFrac(-inner.frac.n, inner.frac.d), unit: inner.unit };
    }
    case "clamp": {
      const inner = evalExpression(expression.value, ctx);
      if (!inner.ok) return inner;
      const min = parseDecimal(expression.min);
      const max = parseDecimal(expression.max);
      if (!min || !max) return failIssue(undefined, "Clamp bounds must be finite decimal numbers.");
      if (compareFrac(min, max) > 0) return failIssue(undefined, "Clamp minimum exceeds maximum.");
      if (compareFrac(inner.frac, min) < 0) return { ok: true, frac: min, unit: inner.unit };
      if (compareFrac(inner.frac, max) > 0) return { ok: true, frac: max, unit: inner.unit };
      return inner;
    }
    case "add":
    case "sub": {
      const left = evalExpression(expression.left, ctx);
      if (!left.ok) return left;
      const right = evalExpression(expression.right, ctx);
      if (!right.ok) return right;
      if (left.unit !== right.unit) {
        return failIssue(
          fieldRef(ctx, expression.left) ?? fieldRef(ctx, expression.right),
          `Unit mismatch: cannot combine ${left.unit} with ${right.unit}.`,
        );
      }
      return {
        ok: true,
        frac:
          expression.op === "add" ? addFrac(left.frac, right.frac) : subFrac(left.frac, right.frac),
        unit: left.unit,
      };
    }
    case "mul": {
      const left = evalExpression(expression.left, ctx);
      if (!left.ok) return left;
      const right = evalExpression(expression.right, ctx);
      if (!right.ok) return right;
      if (left.unit !== "scalar" && right.unit !== "scalar") {
        return failIssue(
          fieldRef(ctx, expression.right),
          `Unit mismatch: cannot multiply ${left.unit} by ${right.unit}.`,
        );
      }
      return {
        ok: true,
        frac: mulFrac(left.frac, right.frac),
        unit: left.unit === "scalar" ? right.unit : left.unit,
      };
    }
    case "div": {
      const left = evalExpression(expression.left, ctx);
      if (!left.ok) return left;
      const right = evalExpression(expression.right, ctx);
      if (!right.ok) return right;
      if (right.frac.n === 0n) {
        return failIssue(fieldRef(ctx, expression.right), "divisor must not be zero.");
      }
      if (right.unit !== "scalar" && right.unit !== left.unit) {
        return failIssue(
          fieldRef(ctx, expression.right),
          `Unit mismatch: cannot divide ${left.unit} by ${right.unit}.`,
        );
      }
      return {
        ok: true,
        frac: divFrac(left.frac, right.frac),
        unit: right.unit === "scalar" ? left.unit : "scalar",
      };
    }
  }
}
function inferExpressionUnit(
  expression: InteractiveExpression,
  inputUnits: ReadonlyMap<string, InteractiveUnit>,
  path: string,
  issues: { path: string; message: string }[],
): InteractiveUnit {
  switch (expression.op) {
    case "input": {
      const unit = inputUnits.get(expression.key);
      if (!unit) {
        issues.push({ path: `${path}.key`, message: `Unknown input ${expression.key}.` });
        return "scalar";
      }
      return unit;
    }
    case "const":
      return expression.unit ?? "scalar";
    case "neg":
      return inferExpressionUnit(expression.value, inputUnits, `${path}.value`, issues);
    case "sum":
    case "mean": {
      let unit: InteractiveUnit | undefined;
      for (const key of expression.inputs) {
        const inputUnit = inputUnits.get(key);
        if (!inputUnit) {
          issues.push({ path: `${path}.inputs`, message: `Unknown input ${key}.` });
          continue;
        }
        if (unit === undefined) unit = inputUnit;
        else if (unit !== inputUnit) {
          issues.push({
            path: `${path}.inputs`,
            message: `Unit mismatch: cannot aggregate ${unit} with ${inputUnit}.`,
          });
        }
      }
      return unit ?? "scalar";
    }
    case "clamp": {
      if (expression.min > expression.max) {
        issues.push({ path: `${path}.min`, message: "Clamp minimum exceeds maximum." });
      }
      return inferExpressionUnit(expression.value, inputUnits, `${path}.value`, issues);
    }
    case "add":
    case "sub": {
      const left = inferExpressionUnit(expression.left, inputUnits, `${path}.left`, issues);
      const right = inferExpressionUnit(expression.right, inputUnits, `${path}.right`, issues);
      if (left !== right) {
        issues.push({
          path,
          message: `Unit mismatch: cannot combine ${left} with ${right}.`,
        });
      }
      return left;
    }
    case "mul": {
      const left = inferExpressionUnit(expression.left, inputUnits, `${path}.left`, issues);
      const right = inferExpressionUnit(expression.right, inputUnits, `${path}.right`, issues);
      if (left !== "scalar" && right !== "scalar") {
        issues.push({ path, message: `Unit mismatch: cannot multiply ${left} by ${right}.` });
        return left;
      }
      return left === "scalar" ? right : left;
    }
    case "div": {
      const left = inferExpressionUnit(expression.left, inputUnits, `${path}.left`, issues);
      const right = inferExpressionUnit(expression.right, inputUnits, `${path}.right`, issues);
      if (right === "scalar") return left;
      if (left === right) return "scalar";
      issues.push({ path, message: `Unit mismatch: cannot divide ${left} by ${right}.` });
      return left;
    }
  }
}

export function validateInteractiveInstrument(input: {
  readonly formFields: readonly InteractiveFormField[];
  readonly rules: InteractiveRulesDefinition;
  readonly outputs: InteractiveOutputsDefinition;
}): InteractiveValidationResult {
  const issues: { path: string; message: string }[] = [];
  if (
    !Number.isInteger(input.rules.precision) ||
    input.rules.precision < 0 ||
    input.rules.precision > 6
  ) {
    issues.push({ path: "rules.precision", message: "Precision must be an integer from 0 to 6." });
  }
  if (!INTERACTIVE_ROUNDING_MODES.includes(input.rules.rounding)) {
    issues.push({ path: "rules.rounding", message: "Unsupported rounding mode." });
  }
  const fieldsByKey = new Map(input.formFields.map((field) => [field.key, field]));
  const inputUnits = new Map<string, InteractiveUnit>();
  const seenInputKeys = new Set<string>();
  input.rules.inputs.forEach((definition, index) => {
    const path = `rules.inputs[${index}]`;
    if (seenInputKeys.has(definition.key)) {
      issues.push({ path: `${path}.key`, message: `Input key ${definition.key} is duplicated.` });
    }
    seenInputKeys.add(definition.key);
    inputUnits.set(definition.key, definition.unit);
    const field = fieldsByKey.get(definition.fieldKey);
    if (!field) {
      issues.push({
        path: `${path}.fieldKey`,
        message: `Input ${definition.key} references missing field ${definition.fieldKey}.`,
      });
      return;
    }
    if (definition.type === "boolean" && field.type !== "checkbox") {
      issues.push({
        path: `${path}.type`,
        message: `Boolean input ${definition.key} requires checkbox field ${definition.fieldKey}.`,
      });
    }
    if (definition.type === "choice") {
      if (field.type !== "select") {
        issues.push({
          path: `${path}.type`,
          message: `Choice input ${definition.key} requires select field ${definition.fieldKey}.`,
        });
      }
      const mapping = definition.choiceValues ?? {};
      const options = new Set((field.options ?? []).map((option) => option.value));
      const keys = Object.keys(mapping);
      if (keys.length === 0) {
        issues.push({
          path: `${path}.choiceValues`,
          message: `Choice input ${definition.key} requires choiceValues.`,
        });
      }
      for (const key of keys) {
        if (!options.has(key)) {
          issues.push({
            path: `${path}.choiceValues.${key}`,
            message: `Choice value ${key} is not an option of field ${definition.fieldKey}.`,
          });
        }
        const parsed = parseDecimal(mapping[key] ?? Number.NaN);
        if (!parsed) {
          issues.push({
            path: `${path}.choiceValues.${key}`,
            message: "Choice score must be a finite number.",
          });
        }
      }
    }
    if (definition.type === "number" || definition.type === "integer") {
      if (field.type !== "short_text" && field.type !== "long_text") {
        issues.push({
          path: `${path}.type`,
          message: `Numeric input ${definition.key} requires a text field ${definition.fieldKey}.`,
        });
      }
    }
  });
  const scoreUnit = inferExpressionUnit(input.rules.score, inputUnits, "rules.score", issues);
  if (scoreUnit !== input.rules.scoreUnit) {
    issues.push({
      path: "rules.score",
      message: `Score unit mismatch: expression yields ${scoreUnit}, expected ${input.rules.scoreUnit}.`,
    });
  }
  const reasonKeys = new Set<string>();
  (input.rules.reasons ?? []).forEach((reason, index) => {
    if (reasonKeys.has(reason.key)) {
      issues.push({
        path: `rules.reasons[${index}].key`,
        message: `Reason key ${reason.key} is duplicated.`,
      });
    }
    reasonKeys.add(reason.key);
    inferExpressionUnit(
      reason.expression,
      inputUnits,
      `rules.reasons[${index}].expression`,
      issues,
    );
  });
  if (input.outputs.currency !== undefined && input.rules.scoreUnit !== "currency_minor") {
    issues.push({
      path: "outputs.currency",
      message: "Currency is only valid when scoreUnit is currency_minor.",
    });
  }
  if (input.rules.scoreUnit === "currency_minor" && input.outputs.currency === undefined) {
    issues.push({
      path: "outputs.currency",
      message: "Currency is required when scoreUnit is currency_minor.",
    });
  }
  if (input.outputs.survey) {
    const metrics: Array<
      ["satisfaction" | "recommendation", InteractiveSurveyMetricDefinition | undefined]
    > = [
      ["satisfaction", input.outputs.survey.satisfaction],
      ["recommendation", input.outputs.survey.recommendation],
    ];
    for (const [metricName, metric] of metrics) {
      if (!metric) continue;
      const path = `outputs.survey.${metricName}`;
      if (!reasonKeys.has(metric.key)) {
        issues.push({
          path: `${path}.key`,
          message: `${metricName} survey metric references missing reason ${metric.key}.`,
        });
      }
      if (!Number.isInteger(metric.scaleMin) || !Number.isInteger(metric.scaleMax)) {
        issues.push({ path, message: "Survey scale bounds must be integers." });
      } else if (metric.scaleMin >= metric.scaleMax) {
        issues.push({ path, message: "Survey scaleMax must be greater than scaleMin." });
      }
    }
  }
  const bandKeys = new Set<string>();
  if (input.outputs.bands.length === 0) {
    issues.push({ path: "outputs.bands", message: "At least one result band is required." });
  }
  input.outputs.bands.forEach((band, index) => {
    const path = `outputs.bands[${index}]`;
    if (bandKeys.has(band.key)) {
      issues.push({ path: `${path}.key`, message: `Band key ${band.key} is duplicated.` });
    }
    bandKeys.add(band.key);
    if (band.min !== undefined && band.min !== null && !parseDecimal(band.min)) {
      issues.push({ path: `${path}.min`, message: "Band minimum must be a finite number." });
    }
    if (band.max !== undefined && band.max !== null && !parseDecimal(band.max)) {
      issues.push({ path: `${path}.max`, message: "Band maximum must be a finite number." });
    }
    if (
      band.min !== undefined &&
      band.min !== null &&
      band.max !== undefined &&
      band.max !== null
    ) {
      if (band.min > band.max) {
        issues.push({ path, message: `Band ${band.key} minimum exceeds maximum.` });
      }
    }
  });
  const summaryFields = input.outputs.m16SummaryFields ?? ["band", "score"];
  const allowedSummary = new Set([
    "band",
    "score",
    "indicative",
    "routeToHuman",
    "nextStep",
    "currency",
    "precision",
    "rounding",
  ]);
  for (const field of summaryFields) {
    if (field.startsWith("reason.")) {
      if (!reasonKeys.has(field.slice("reason.".length))) {
        issues.push({
          path: "outputs.m16SummaryFields",
          message: `Summary field ${field} references a missing reason.`,
        });
      }
      continue;
    }
    if (!allowedSummary.has(field)) {
      issues.push({
        path: "outputs.m16SummaryFields",
        message: `Unsupported approved summary field ${field}.`,
      });
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true };
}

export function evaluateInteractiveInstrument(input: {
  readonly formFields: readonly InteractiveFormField[];
  readonly rules: InteractiveRulesDefinition;
  readonly outputs: InteractiveOutputsDefinition;
  readonly answers: Readonly<Record<string, unknown>>;
}): InteractiveEvaluation {
  const validation = validateInteractiveInstrument({
    formFields: input.formFields,
    rules: input.rules,
    outputs: input.outputs,
  });
  if (!validation.ok) {
    return {
      ok: false,
      errors: validation.issues.map((issue) => ({ message: `${issue.path}: ${issue.message}` })),
      message: validation.issues
        .map((issue) => `${issue.path}: ${issue.message}`)
        .join("; ")
        .slice(0, 500),
    };
  }
  const fieldsByKey = new Map(input.formFields.map((field) => [field.key, field]));
  const inputDefs = new Map(input.rules.inputs.map((definition) => [definition.key, definition]));
  const values = new Map<string, { frac: Frac; unit: InteractiveUnit }>();
  const missingInputs = new Set<string>();
  const errors: InteractiveEvaluationIssue[] = [];
  for (const definition of input.rules.inputs) {
    const field = fieldsByKey.get(definition.fieldKey);
    if (!field) {
      errors.push({
        fieldKey: definition.fieldKey,
        message: `Input ${definition.key} references missing field ${definition.fieldKey}.`,
      });
      continue;
    }
    const raw = input.answers[field.id];
    const missing =
      raw === undefined || raw === null || (typeof raw === "string" && raw.trim().length === 0);
    if (missing) {
      if (definition.required === false) {
        missingInputs.add(definition.key);
      } else {
        errors.push({ fieldKey: definition.fieldKey, message: "answer is required." });
      }
      continue;
    }
    if (definition.type === "boolean") {
      if (typeof raw !== "boolean") {
        errors.push({ fieldKey: definition.fieldKey, message: "must be true or false." });
        continue;
      }
      const value = raw ? (definition.trueValue ?? 1) : (definition.falseValue ?? 0);
      const parsed = parseDecimal(value);
      if (!parsed) {
        errors.push({ fieldKey: definition.fieldKey, message: "boolean mapping is invalid." });
        continue;
      }
      values.set(definition.key, { frac: parsed, unit: definition.unit });
      continue;
    }
    if (definition.type === "choice") {
      if (typeof raw !== "string") {
        errors.push({ fieldKey: definition.fieldKey, message: "must be an offered option." });
        continue;
      }
      const mapping = definition.choiceValues ?? {};
      if (!Object.hasOwn(mapping, raw)) {
        errors.push({
          fieldKey: definition.fieldKey,
          message: "must be an offered and scored option.",
        });
        continue;
      }
      const parsed = parseDecimal(mapping[raw] ?? Number.NaN);
      if (!parsed) {
        errors.push({ fieldKey: definition.fieldKey, message: "choice mapping is invalid." });
        continue;
      }
      values.set(definition.key, { frac: parsed, unit: definition.unit });
      continue;
    }
    if (typeof raw !== "number" && typeof raw !== "string") {
      errors.push({ fieldKey: definition.fieldKey, message: "must be a number." });
      continue;
    }
    const parsed = parseDecimal(raw);
    if (!parsed) {
      errors.push({ fieldKey: definition.fieldKey, message: "must be a finite number." });
      continue;
    }
    if (definition.type === "integer" && parsed.d !== 1n) {
      errors.push({ fieldKey: definition.fieldKey, message: "must be a whole number." });
      continue;
    }
    values.set(definition.key, { frac: parsed, unit: definition.unit });
  }
  if (errors.length > 0) {
    return {
      ok: false,
      errors,
      message: errors
        .map((error) => `${error.fieldKey ? `${error.fieldKey}: ` : ""}${error.message}`)
        .join("; ")
        .slice(0, 500),
    };
  }
  const context: EvalContext = { inputs: values, missingInputs, inputDefs };
  const scoreOutcome = evalExpression(input.rules.score, context);
  if (!scoreOutcome.ok) {
    return {
      ok: false,
      errors: [scoreOutcome.error],
      message: `${scoreOutcome.error.fieldKey ? `${scoreOutcome.error.fieldKey}: ` : ""}${scoreOutcome.error.message}`,
    };
  }
  if (scoreOutcome.unit !== input.rules.scoreUnit) {
    const message = `Score unit mismatch: expression yields ${scoreOutcome.unit}, expected ${input.rules.scoreUnit}.`;
    return { ok: false, errors: [{ message }], message };
  }
  const roundedScore = roundValue(scoreOutcome.frac, input.rules.precision, input.rules.rounding);
  const reasons: InteractiveEvaluationResult["reasons"][number][] = [];
  for (const reason of input.rules.reasons ?? []) {
    if (reason.skipWhenUnanswered) {
      const referenced = new Set<string>();
      collectInputKeys(reason.expression, referenced);
      if ([...referenced].some((key) => missingInputs.has(key))) continue;
    }
    const outcome = evalExpression(reason.expression, context);
    if (!outcome.ok) {
      const message = `${outcome.error.fieldKey ? `${outcome.error.fieldKey}: ` : ""}${outcome.error.message}`;
      return {
        ok: false,
        errors: [
          {
            ...(outcome.error.fieldKey ? { fieldKey: outcome.error.fieldKey } : {}),
            message: outcome.error.message,
          },
        ],
        message,
      };
    }
    const rounded = roundValue(outcome.frac, input.rules.precision, input.rules.rounding);
    reasons.push({
      key: reason.key,
      label: reason.label,
      value: rounded.number,
      formatted: rounded.formatted,
      unit: outcome.unit,
    });
  }
  let matchedBand: InteractiveBandDefinition | null = null;
  for (const band of input.outputs.bands) {
    if (band.min !== undefined && band.min !== null) {
      const min = parseDecimal(band.min);
      if (!min) continue;
      const compare = compareFrac(roundedScore.frac, min);
      const inclusive = band.minInclusive ?? true;
      if (inclusive ? compare < 0 : compare <= 0) continue;
    }
    if (band.max !== undefined && band.max !== null) {
      const max = parseDecimal(band.max);
      if (!max) continue;
      const compare = compareFrac(roundedScore.frac, max);
      const inclusive = band.maxInclusive ?? true;
      if (inclusive ? compare > 0 : compare >= 0) continue;
    }
    matchedBand = band;
    break;
  }
  if (!matchedBand) {
    const message = `No result band matched score ${roundedScore.formatted}.`;
    return { ok: false, errors: [{ message }], message };
  }
  const currency = input.outputs.currency ?? null;
  let scoreDisplay: string | null = roundedScore.formatted;
  if (currency !== null && input.rules.scoreUnit === "currency_minor") {
    const major = makeFrac(roundedScore.frac.n, roundedScore.frac.d * 100n);
    const majorScaled = roundScaled(major, 2, input.rules.rounding);
    scoreDisplay = `${currency} ${formatScaled(majorScaled, 2)}`;
  }
  return {
    ok: true,
    result: {
      band: {
        key: matchedBand.key,
        label: matchedBand.label,
        summary: matchedBand.summary,
      },
      score: roundedScore.number,
      scoreFormatted: roundedScore.formatted,
      scoreUnit: input.rules.scoreUnit,
      currency,
      precision: input.rules.precision,
      rounding: input.rules.rounding,
      scoreDisplay,
      reasons,
      assumptions: input.outputs.assumptions ?? [],
      nextStep:
        matchedBand.nextStep ??
        input.outputs.nextStep ??
        "Review this result with a qualified staff member.",
      indicative: input.outputs.indicative ?? true,
      routeToHuman: matchedBand.routeToHuman ?? false,
    },
  };
}

export function approvedAssessmentSummary(input: {
  readonly result: InteractiveEvaluationResult;
  readonly resultId: string;
  readonly instrumentKey: string;
  readonly instrumentVersion: number;
  readonly summaryFields: readonly string[];
}): Record<string, unknown> {
  const summary: Record<string, unknown> = {
    resultId: input.resultId,
    instrumentKey: input.instrumentKey,
    instrumentVersion: input.instrumentVersion,
  };
  for (const field of input.summaryFields) {
    if (field === "band") summary.band = input.result.band.key;
    else if (field === "score") summary.score = input.result.score;
    else if (field === "indicative") summary.indicative = input.result.indicative;
    else if (field === "routeToHuman") summary.routeToHuman = input.result.routeToHuman;
    else if (field === "nextStep") summary.nextStep = input.result.nextStep;
    else if (field === "currency") summary.currency = input.result.currency;
    else if (field === "precision") summary.precision = input.result.precision;
    else if (field === "rounding") summary.rounding = input.result.rounding;
    else if (field.startsWith("reason.")) {
      const key = field.slice("reason.".length);
      const reason = input.result.reasons.find((entry) => entry.key === key);
      if (reason) summary[field] = reason.value;
    }
  }
  return summary;
}
