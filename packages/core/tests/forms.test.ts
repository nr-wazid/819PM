import { describe, expect, it } from "vitest";
import { evaluateFormVisibility, validateFormAnswers, validateFormDefinition } from "../src/forms";

const fields = [
  {
    id: "name",
    key: "name",
    label: "Name",
    type: "short_text" as const,
    required: true,
    stepId: "s1",
  },
  {
    id: "topic",
    key: "topic",
    label: "Topic",
    type: "select" as const,
    required: true,
    stepId: "s1",
    options: [
      { value: "a", label: "A" },
      { value: "b", label: "B" },
    ],
  },
  {
    id: "extra",
    key: "extra",
    label: "Extra",
    type: "short_text" as const,
    required: true,
    stepId: "s2",
  },
];
const steps = [
  { id: "s1", title: "One" },
  { id: "s2", title: "Two" },
];
const conditions = { extra: { fieldId: "topic", operator: "equals" as const, value: "a" } };

describe("form visibility and answer validation", () => {
  it("evaluates conditional visibility and discards hidden answers", () => {
    const answers = { name: "Ada", topic: "b", extra: "secret hidden answer" };
    const visible = evaluateFormVisibility({ fields, conditions, answers });
    expect(visible.has("extra")).toBe(false);
    const validated = validateFormAnswers({ fields, conditions, answers });
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.cleanAnswers).toEqual({ name: "Ada", topic: "b" });
      expect(validated.hiddenFieldIds).toEqual(["extra"]);
    }
  });

  it("requires visible required fields and rejects unknown fields", () => {
    const missing = validateFormAnswers({
      fields,
      conditions,
      answers: { name: "Ada", topic: "a" },
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.errors[0]?.fieldId).toBe("extra");
    const unknown = validateFormAnswers({
      fields,
      conditions,
      answers: { name: "Ada", topic: "b", mystery: "x" },
    });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.errors[0]?.fieldId).toBe("mystery");
  });

  it("rejects invalid definitions including condition cycles", () => {
    expect(validateFormDefinition({ fields, steps, conditions }).ok).toBe(true);
    expect(
      validateFormDefinition({
        fields: fields.map((field) => ({ ...field, stepId: "s1" })),
        steps,
        conditions: {
          name: { fieldId: "topic", operator: "is_answered" },
          topic: { fieldId: "name", operator: "is_answered" },
        },
      }).ok,
    ).toBe(false);
    expect(
      validateFormDefinition({
        fields: [{ ...fields[0]!, stepId: "missing" }],
        steps,
      }).ok,
    ).toBe(false);
  });
});
