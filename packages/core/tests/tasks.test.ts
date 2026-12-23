import { describe, expect, it } from "vitest";
import { canTransitionTaskState, isTaskOverdue, nextTaskOccurrence } from "../src/tasks";

describe("task scheduling rules", () => {
  it("computes daily and weekly recurrence intervals", () => {
    const base = Date.UTC(2027, 0, 11, 9, 30);
    expect(nextTaskOccurrence(base, "daily", 2)).toBe(Date.UTC(2027, 0, 13, 9, 30));
    expect(nextTaskOccurrence(base, "weekly", 3)).toBe(Date.UTC(2027, 1, 1, 9, 30));
  });

  it("clamps monthly recurrence to the last day of the target month", () => {
    const jan31 = Date.UTC(2027, 0, 31, 15, 45, 12, 250);
    expect(nextTaskOccurrence(jan31, "monthly", 1)).toBe(Date.UTC(2027, 1, 28, 15, 45, 12, 250));
    expect(nextTaskOccurrence(Date.UTC(2028, 0, 31), "monthly", 1)).toBe(Date.UTC(2028, 1, 29));
  });

  it("enforces task state transitions and overdue status", () => {
    expect(canTransitionTaskState("open", "in_progress")).toBe(true);
    expect(canTransitionTaskState("done", "cancelled")).toBe(false);
    expect(canTransitionTaskState("done", "open")).toBe(true);
    expect(isTaskOverdue({ state: "open", dueAt: 99 }, 100)).toBe(true);
    expect(isTaskOverdue({ state: "done", dueAt: 99 }, 100)).toBe(false);
    expect(isTaskOverdue({ state: "in_progress", dueAt: null }, 100)).toBe(false);
  });
});
