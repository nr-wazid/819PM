export const TASK_STATES = ["open", "in_progress", "done", "cancelled"] as const;
export type TaskState = (typeof TASK_STATES)[number];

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
