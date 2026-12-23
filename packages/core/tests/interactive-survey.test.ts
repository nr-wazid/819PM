import { describe, expect, it } from "vitest";
import {
  evaluateInteractiveInstrument,
  type InteractiveFormField,
  type InteractiveRulesDefinition,
} from "../src/interactive";

const fields: InteractiveFormField[] = [
  { id: "satisfaction", key: "satisfaction", type: "short_text" },
  { id: "recommendation", key: "recommendation", type: "short_text" },
  { id: "quantity", key: "quantity", type: "short_text" },
  { id: "unit_price", key: "unit_price", type: "short_text" },
];

describe("interactive aggregate and currency rules", () => {
  it("averages answered items only and skips unanswered reasons", () => {
    const rules: InteractiveRulesDefinition = {
      precision: 2,
      rounding: "half_up",
      scoreUnit: "score",
      inputs: [
        {
          key: "satisfaction",
          fieldKey: "satisfaction",
          type: "integer",
          unit: "score",
          required: false,
        },
        {
          key: "recommendation",
          fieldKey: "recommendation",
          type: "integer",
          unit: "score",
          required: false,
        },
      ],
      score: { op: "mean", inputs: ["satisfaction", "recommendation"] },
      reasons: [
        {
          key: "satisfaction",
          label: "Satisfaction",
          expression: { op: "input", key: "satisfaction" },
          skipWhenUnanswered: true,
        },
        {
          key: "recommendation",
          label: "Recommendation",
          expression: { op: "input", key: "recommendation" },
          skipWhenUnanswered: true,
        },
      ],
    };
    const outputs = {
      bands: [{ key: "recorded", label: "Recorded", summary: "Recorded." }],
      survey: {
        satisfaction: { key: "satisfaction", scaleMin: 1, scaleMax: 5 },
        recommendation: { key: "recommendation", scaleMin: 0, scaleMax: 10 },
      },
    };
    const partial = evaluateInteractiveInstrument({
      formFields: fields,
      rules,
      outputs,
      answers: { satisfaction: "4" },
    });
    expect(partial.ok).toBe(true);
    if (partial.ok) {
      expect(partial.result.score).toBe(4);
      expect(partial.result.reasons.map((reason) => reason.key)).toEqual(["satisfaction"]);
    }
    const full = evaluateInteractiveInstrument({
      formFields: fields,
      rules,
      outputs,
      answers: { satisfaction: "5", recommendation: "10" },
    });
    expect(full.ok).toBe(true);
    if (full.ok) {
      expect(full.result.score).toBe(7.5);
      expect(full.result.reasons).toHaveLength(2);
    }
    const empty = evaluateInteractiveInstrument({
      formFields: fields,
      rules,
      outputs,
      answers: {},
    });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.message).toContain("At least one answered input is required");
  });

  it("formats currency estimates with original currency and rounding mode", () => {
    const rules = {
      precision: 0,
      rounding: "half_even" as const,
      scoreUnit: "currency_minor" as const,
      inputs: [
        {
          key: "quantity",
          fieldKey: "quantity",
          type: "integer" as const,
          unit: "scalar" as const,
          required: true,
        },
        {
          key: "unit_price",
          fieldKey: "unit_price",
          type: "number" as const,
          unit: "currency_minor" as const,
          required: true,
        },
      ],
      score: {
        op: "mul" as const,
        left: { op: "input" as const, key: "quantity" },
        right: { op: "input" as const, key: "unit_price" },
      },
    };
    const outputs = {
      currency: "USD",
      bands: [{ key: "estimate", label: "Estimate", summary: "Estimate." }],
    };
    const evaluated = evaluateInteractiveInstrument({
      formFields: fields,
      rules,
      outputs,
      answers: { quantity: "1", unit_price: "1250.5" },
    });
    expect(evaluated.ok).toBe(true);
    if (evaluated.ok) {
      expect(evaluated.result.score).toBe(1250);
      expect(evaluated.result.currency).toBe("USD");
      expect(evaluated.result.rounding).toBe("half_even");
      expect(evaluated.result.precision).toBe(0);
      expect(evaluated.result.scoreDisplay).toBe("USD 12.50");
    }
  });

  it("rejects survey metrics referencing missing reasons", () => {
    const rules: InteractiveRulesDefinition = {
      precision: 0,
      rounding: "half_up",
      scoreUnit: "score",
      inputs: [
        {
          key: "satisfaction",
          fieldKey: "satisfaction",
          type: "integer",
          unit: "score",
          required: false,
        },
      ],
      score: { op: "input", key: "satisfaction" },
      reasons: [
        {
          key: "satisfaction",
          label: "Satisfaction",
          expression: { op: "input", key: "satisfaction" },
          skipWhenUnanswered: true,
        },
      ],
    };
    const evaluated = evaluateInteractiveInstrument({
      formFields: fields,
      rules,
      outputs: {
        bands: [{ key: "recorded", label: "Recorded", summary: "Recorded." }],
        survey: { recommendation: { key: "missing", scaleMin: 0, scaleMax: 10 } },
      },
      answers: { satisfaction: "4" },
    });
    expect(evaluated.ok).toBe(false);
    if (!evaluated.ok) expect(evaluated.message).toContain("missing reason");
  });
});
