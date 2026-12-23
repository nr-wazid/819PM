import { normalizeCrmChannelValue } from "./crm";

export interface FormFieldDefinition {
  readonly id: string;
  readonly key: string;
  readonly label: string;
  readonly type: "short_text" | "long_text" | "email" | "phone" | "select" | "checkbox";
  readonly required?: boolean;
  readonly options?: readonly { readonly value: string; readonly label: string }[];
  readonly placeholder?: string;
  readonly helpText?: string;
  readonly stepId: string;
}
export interface FormStepDefinition {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
}
export interface FormConditionDefinition {
  readonly fieldId: string;
  readonly operator: "equals" | "not_equals" | "is_answered" | "not_answered" | "includes";
  readonly value?: string;
}
export type FormConditions = Readonly<Record<string, FormConditionDefinition>>;
export interface FormActionDefinition {
  readonly key: string;
  readonly kind: "contact_intake" | "consent_record" | "notification";
  readonly config?: Readonly<Record<string, unknown>>;
}
export interface FormDefinition {
  readonly fields: readonly FormFieldDefinition[];
  readonly steps: readonly FormStepDefinition[];
  readonly conditions: Readonly<Record<string, FormConditionDefinition>>;
  readonly actions: readonly FormActionDefinition[];
}

export const DEFAULT_FORM_ACTIONS: readonly FormActionDefinition[] = Object.freeze([
  { key: "contact_intake", kind: "contact_intake" },
  { key: "consent_record", kind: "consent_record" },
  { key: "notification", kind: "notification" },
]);

export type FormDefinitionValidation =
  | { readonly ok: true; readonly definition: FormDefinition }
  | {
      readonly ok: false;
      readonly issues: readonly { readonly path: string; readonly message: string }[];
    };

export function validateFormDefinition(input: {
  readonly fields: readonly FormFieldDefinition[];
  readonly steps: readonly FormStepDefinition[];
  readonly conditions?: FormConditions;
  readonly actions?: readonly FormActionDefinition[];
}): FormDefinitionValidation {
  const issues: Array<{ path: string; message: string }> = [];
  if (input.steps.length === 0)
    issues.push({ path: "steps", message: "At least one step is required." });
  if (input.fields.length === 0)
    issues.push({ path: "fields", message: "At least one field is required." });
  const stepIds = new Set<string>();
  input.steps.forEach((step, index) => {
    if (stepIds.has(step.id)) {
      issues.push({ path: `steps[${index}].id`, message: `Step id ${step.id} is duplicated.` });
    }
    stepIds.add(step.id);
  });
  const fieldIds = new Set<string>();
  const fieldKeys = new Set<string>();
  input.fields.forEach((field, index) => {
    if (fieldIds.has(field.id)) {
      issues.push({ path: `fields[${index}].id`, message: `Field id ${field.id} is duplicated.` });
    }
    fieldIds.add(field.id);
    if (fieldKeys.has(field.key)) {
      issues.push({
        path: `fields[${index}].key`,
        message: `Field key ${field.key} is duplicated.`,
      });
    }
    fieldKeys.add(field.key);
    if (!stepIds.has(field.stepId)) {
      issues.push({
        path: `fields[${index}].stepId`,
        message: `Field ${field.key} references missing step ${field.stepId}.`,
      });
    }
    if (field.type === "select") {
      if (!field.options || field.options.length === 0) {
        issues.push({
          path: `fields[${index}].options`,
          message: `Select field ${field.key} requires options.`,
        });
      } else {
        const values = new Set<string>();
        field.options.forEach((option, optionIndex) => {
          if (values.has(option.value)) {
            issues.push({
              path: `fields[${index}].options[${optionIndex}].value`,
              message: `Option value ${option.value} is duplicated.`,
            });
          }
          values.add(option.value);
        });
      }
    }
  });
  const conditions = input.conditions ?? {};
  for (const [fieldId, condition] of Object.entries(conditions)) {
    if (!fieldIds.has(fieldId)) {
      issues.push({
        path: `conditions.${fieldId}`,
        message: `Condition targets missing field ${fieldId}.`,
      });
    }
    if (!fieldIds.has(condition.fieldId)) {
      issues.push({
        path: `conditions.${fieldId}.fieldId`,
        message: `Condition references missing field ${condition.fieldId}.`,
      });
    }
    if (fieldId === condition.fieldId) {
      issues.push({
        path: `conditions.${fieldId}.fieldId`,
        message: "A field condition cannot reference itself.",
      });
    }
    if (
      (condition.operator === "equals" ||
        condition.operator === "not_equals" ||
        condition.operator === "includes") &&
      (condition.value === undefined || condition.value.length === 0)
    ) {
      issues.push({
        path: `conditions.${fieldId}.value`,
        message: "Condition comparison requires a value.",
      });
    }
  }
  for (const fieldId of fieldIds) {
    // Cycle detection with explicit recursive stack.
    const seen = new Set<string>();
    let cursor: string | undefined = fieldId;
    while (cursor !== undefined) {
      if (seen.has(cursor)) {
        issues.push({
          path: `conditions.${fieldId}`,
          message: "Form visibility conditions contain a cycle.",
        });
        break;
      }
      seen.add(cursor);
      const condition: FormConditionDefinition | undefined = conditions[cursor];
      cursor = condition?.fieldId;
    }
  }
  const actions = input.actions ?? DEFAULT_FORM_ACTIONS;
  const actionKeys = new Set<string>();
  actions.forEach((action, index) => {
    if (actionKeys.has(action.key)) {
      issues.push({
        path: `actions[${index}].key`,
        message: `Action key ${action.key} is duplicated.`,
      });
    }
    actionKeys.add(action.key);
  });
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    definition: {
      fields: input.fields,
      steps: input.steps,
      conditions,
      actions,
    },
  };
}

function isAnswered(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}
function stringValue(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map((entry) => String(entry)).join(",");
  return "";
}
function conditionMatches(condition: FormConditionDefinition, value: unknown): boolean {
  const expected = condition.value ?? "";
  switch (condition.operator) {
    case "is_answered":
      return isAnswered(value);
    case "not_answered":
      return !isAnswered(value);
    case "equals":
      return stringValue(value) === expected;
    case "not_equals":
      return stringValue(value) !== expected;
    case "includes":
      if (Array.isArray(value)) return value.map((entry) => String(entry)).includes(expected);
      return stringValue(value).includes(expected);
  }
}

export function evaluateFormVisibility(input: {
  readonly fields: readonly FormFieldDefinition[];
  readonly conditions: FormConditions;
  readonly answers: Readonly<Record<string, unknown>>;
}): Set<string> {
  const byId = new Map(input.fields.map((field) => [field.id, field]));
  const memo = new Map<string, boolean>();
  const visible = (fieldId: string, stack: Set<string>): boolean => {
    const cached = memo.get(fieldId);
    if (cached !== undefined) return cached;
    const condition = input.conditions[fieldId];
    if (!condition) {
      memo.set(fieldId, true);
      return true;
    }
    if (stack.has(fieldId)) return false;
    stack.add(fieldId);
    const referencedVisible = byId.has(condition.fieldId)
      ? visible(condition.fieldId, stack)
      : true;
    stack.delete(fieldId);
    const result =
      referencedVisible && conditionMatches(condition, input.answers[condition.fieldId]);
    memo.set(fieldId, result);
    return result;
  };
  const result = new Set<string>();
  for (const field of input.fields) {
    if (visible(field.id, new Set())) result.add(field.id);
  }
  return result;
}

export interface FormValueError {
  readonly fieldId: string;
  readonly message: string;
}
export type FormValueValidation =
  | {
      readonly ok: true;
      readonly visibleFieldIds: readonly string[];
      readonly hiddenFieldIds: readonly string[];
      readonly cleanAnswers: Readonly<Record<string, unknown>>;
    }
  | { readonly ok: false; readonly errors: readonly FormValueError[] };

export function validateFormAnswers(input: {
  readonly fields: readonly FormFieldDefinition[];
  readonly conditions: FormConditions;
  readonly answers: Readonly<Record<string, unknown>>;
}): FormValueValidation {
  const errors: FormValueError[] = [];
  const fieldById = new Map(input.fields.map((field) => [field.id, field]));
  for (const fieldId of Object.keys(input.answers)) {
    if (!fieldById.has(fieldId)) {
      errors.push({ fieldId, message: "Unknown form field." });
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  const visible = evaluateFormVisibility(input);
  const clean: Record<string, unknown> = {};
  const hiddenFieldIds: string[] = [];
  for (const field of input.fields) {
    if (!visible.has(field.id)) {
      hiddenFieldIds.push(field.id);
      continue;
    }
    const raw = input.answers[field.id];
    if (field.type === "checkbox") {
      if (raw === undefined || raw === null) {
        if (field.required)
          errors.push({ fieldId: field.id, message: "Required checkbox must be checked." });
        continue;
      }
      if (typeof raw !== "boolean") {
        errors.push({ fieldId: field.id, message: "Answer must be true or false." });
        continue;
      }
      if (field.required && !raw) {
        errors.push({ fieldId: field.id, message: "Required checkbox must be checked." });
        continue;
      }
      clean[field.id] = raw;
      continue;
    }
    if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim().length === 0)) {
      if (field.required) {
        errors.push({ fieldId: field.id, message: "This field is required." });
      }
      continue;
    }
    if (
      field.type === "select" ||
      field.type === "short_text" ||
      field.type === "long_text" ||
      field.type === "email" ||
      field.type === "phone"
    ) {
      if (typeof raw !== "string") {
        errors.push({ fieldId: field.id, message: "Answer must be text." });
        continue;
      }
      const value = raw.trim();
      const maxLength = field.type === "long_text" ? 4000 : 300;
      if (value.length > maxLength) {
        errors.push({ fieldId: field.id, message: `Answer exceeds ${maxLength} characters.` });
        continue;
      }
      if (field.type === "select") {
        if (!(field.options ?? []).some((option) => option.value === value)) {
          errors.push({ fieldId: field.id, message: "Select an offered option." });
          continue;
        }
      }
      if (field.type === "email") {
        if (normalizeCrmChannelValue("email", value) === null) {
          errors.push({ fieldId: field.id, message: "Enter a valid email address." });
          continue;
        }
      }
      if (field.type === "phone") {
        if (normalizeCrmChannelValue("phone", value) === null) {
          errors.push({ fieldId: field.id, message: "Enter a valid phone number." });
          continue;
        }
      }
      clean[field.id] = value;
    } else {
      errors.push({ fieldId: field.id, message: "Unsupported field type." });
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    visibleFieldIds: input.fields.filter((field) => visible.has(field.id)).map((field) => field.id),
    hiddenFieldIds,
    cleanAnswers: clean,
  };
}

export function defaultActionsIfMissing(
  actions: readonly FormActionDefinition[] | undefined,
): readonly FormActionDefinition[] {
  return actions && actions.length > 0 ? actions : DEFAULT_FORM_ACTIONS;
}
