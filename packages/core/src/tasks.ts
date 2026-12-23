export const TASK_STATES = ["open", "in_progress", "done", "cancelled"] as const;
export type TaskState = (typeof TASK_STATES)[number];

export const TASK_RECURRENCE_FREQUENCIES = ["daily", "weekly", "monthly"] as const;
export type TaskRecurrenceFrequency = (typeof TASK_RECURRENCE_FREQUENCIES)[number];

export function nextTaskOccurrence(
  dueAt: number,
  frequency: TaskRecurrenceFrequency,
  interval: number,
): number {
  if (!Number.isSafeInteger(dueAt) || dueAt < 0) throw new Error("Invalid task due date");
  if (!Number.isSafeInteger(interval) || interval < 1 || interval > 365) {
    throw new Error("Recurrence interval must be between 1 and 365");
  }
  const dayMs = 24 * 60 * 60 * 1000;
  if (frequency === "daily") return dueAt + interval * dayMs;
  if (frequency === "weekly") return dueAt + interval * 7 * dayMs;
  const date = new Date(dueAt);
  const originalDay = date.getUTCDate();
  const totalMonths = date.getUTCMonth() + interval;
  const year = date.getUTCFullYear() + Math.floor(totalMonths / 12);
  const month = ((totalMonths % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(originalDay, lastDay);
  return Date.UTC(
    year,
    month,
    day,
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
    date.getUTCMilliseconds(),
  );
}

const TASK_TRANSITIONS: Readonly<Record<TaskState, readonly TaskState[]>> = Object.freeze({
  open: ["in_progress", "done", "cancelled"],
  in_progress: ["open", "done", "cancelled"],
  done: ["open"],
  cancelled: ["open"],
});

export function canTransitionTaskState(from: TaskState, to: TaskState): boolean {
  if (from === to) return true;
  return TASK_TRANSITIONS[from].includes(to);
}

export function isTaskOverdue(
  task: { readonly state: TaskState; readonly dueAt: number | null },
  now: number,
): boolean {
  return (
    (task.state === "open" || task.state === "in_progress") &&
    task.dueAt !== null &&
    task.dueAt < now
  );
}
