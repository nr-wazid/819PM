"use client";

import type { TaskDetailResponse, TaskListResponse, TaskView } from "@sbp/contracts";
import { type FormEvent, useCallback, useEffect, useState } from "react";

const STATE_LABELS: Record<string, string> = {
  open: "Open",
  in_progress: "In progress",
  done: "Done",
  cancelled: "Cancelled",
};

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // use fallback
  }
  return fallback;
}

function localTime(value: number | null): string {
  if (value === null) return "No due date";
  return new Date(value).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function dueInputValue(value: number | null): string {
  if (value === null) return "";
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(value - offset).toISOString().slice(0, 16);
}

export default function TasksAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [tasks, setTasks] = useState<TaskView[]>([]);
  const [now, setNow] = useState(0);
  const [filter, setFilter] = useState<"mine" | "team">("mine");
  const [stateFilter, setStateFilter] = useState("all");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [selected, setSelected] = useState<TaskDetailResponse | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [createForm, setCreateForm] = useState({
    title: "",
    target: "",
    assigneeUserId: "",
    dueAt: "",
    priority: "3",
    sourceKey: "",
    reason: "",
    recurrenceFrequency: "none",
    recurrenceInterval: "1",
    escalationMinutes: "",
  });
  const [assignForm, setAssignForm] = useState({
    taskId: "",
    userId: "",
    dueAt: "",
    reason: "",
  });
  const [stateReason, setStateReason] = useState("");

  const load = useCallback(async (view: "mine" | "team", stateValue: string, overdue: boolean) => {
    const params = new URLSearchParams();
    params.set("assignee", view === "mine" ? "me" : "all");
    if (stateValue !== "all") params.set("state", stateValue);
    if (overdue) params.set("overdue", "true");
    const response = await fetch(`/api/v1/tasks?${params.toString()}`, {
      credentials: "same-origin",
    });
    if (!response.ok) {
      setError(await errorMessage(response, "Tasks could not be loaded."));
      setTasks([]);
      return;
    }
    const data = (await response.json()) as TaskListResponse;
    setTasks(data.tasks);
    setNow(data.now);
  }, []);

  const openTask = useCallback(async (taskId: string) => {
    const response = await fetch(`/api/v1/tasks/${encodeURIComponent(taskId)}`, {
      credentials: "same-origin",
    });
    if (!response.ok) {
      setError(await errorMessage(response, "Task detail could not be loaded."));
      return;
    }
    const detail = (await response.json()) as TaskDetailResponse;
    setSelected(detail);
    setAssignForm({
      taskId: detail.task.id,
      userId: detail.task.assigneeUserId,
      dueAt: dueInputValue(detail.task.dueAt),
      reason: "",
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function initial() {
      try {
        const sessionResponse = await fetch("/api/auth/get-session", {
          credentials: "same-origin",
        });
        const session = (await sessionResponse.json().catch(() => null)) as {
          user?: { email?: string; id?: string };
        } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        if (cancelled) return;
        setEmail(session.user.email ?? "");
        setCreateForm((current) => ({
          ...current,
          assigneeUserId: current.assigneeUserId || (session.user?.id ?? ""),
        }));
        await load("mine", "all", false);
        const queryTask = new URLSearchParams(window.location.search).get("task");
        if (queryTask) await openTask(queryTask);
      } catch {
        if (!cancelled) setError("Tasks could not be loaded. Check the connection and reload.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void initial();
    return () => {
      cancelled = true;
    };
  }, [load, openTask]);

  async function refresh() {
    await load(filter, stateFilter, overdueOnly);
    if (selected) await openTask(selected.task.id);
  }

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const dueAt = createForm.dueAt ? new Date(createForm.dueAt).getTime() : null;
      const response = await fetch("/api/v1/tasks", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: createForm.title,
          target: createForm.target,
          assigneeUserId: createForm.assigneeUserId,
          ...(dueAt !== null ? { dueAt } : {}),
          priority: Number(createForm.priority),
          sourceKey: createForm.sourceKey,
          ...(createForm.reason.trim() ? { reason: createForm.reason } : {}),
          ...(createForm.recurrenceFrequency !== "none"
            ? {
                recurrence: {
                  frequency: createForm.recurrenceFrequency,
                  interval: Number(createForm.recurrenceInterval || "1"),
                },
              }
            : {}),
          ...(createForm.escalationMinutes.trim() !== ""
            ? { escalationMinutes: Number(createForm.escalationMinutes) }
            : {}),
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "The task could not be created."));
        return;
      }
      const data = (await response.json()) as { task: TaskView };
      setMessage(`Task ${data.task.id.slice(0, 8)} saved.`);
      setCreateForm((current) => ({
        ...current,
        title: "",
        sourceKey: "",
        reason: "",
      }));
      await refresh();
    } catch {
      setError("The task could not be created. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function assignTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selected) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const dueAt = assignForm.dueAt ? new Date(assignForm.dueAt).getTime() : null;
      const response = await fetch(
        `/api/v1/tasks/${encodeURIComponent(selected.task.id)}/assignment`,
        {
          method: "PUT",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            userId: assignForm.userId,
            dueAt,
            ...(assignForm.reason.trim() ? { reason: assignForm.reason } : {}),
          }),
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "The task could not be reassigned."));
        return;
      }
      setMessage("Assignment updated; the previous reminder was superseded.");
      await refresh();
    } catch {
      setError("The task could not be reassigned. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function changeState(taskId: string, state: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/tasks/${encodeURIComponent(taskId)}/state`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          state,
          ...(stateReason.trim() ? { reason: stateReason } : {}),
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "The task state could not be changed."));
        return;
      }
      setMessage(`Task moved to ${STATE_LABELS[state] ?? state}.`);
      await refresh();
    } catch {
      setError("The task state could not be changed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <h1>Tasks</h1>
        <p role="status">Loading tasks…</p>
      </>
    );
  }

  const boards = ["open", "in_progress", "done", "cancelled"];
  return (
    <>
      <h1>Tasks</h1>
      <p>
        Signed in as <strong>{email}</strong>. Due dates are shown in your local time.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/account">Account and devices</a> ·{" "}
        <a href="/admin/crm">CRM contacts</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <div>
        <label htmlFor="task-view">View</label>
        <select
          id="task-view"
          value={filter}
          onChange={(event) => {
            const next = event.target.value === "team" ? "team" : "mine";
            setFilter(next);
            void load(next, stateFilter, overdueOnly);
          }}
        >
          <option value="mine">My work</option>
          <option value="team">Team</option>
        </select>
        <label htmlFor="task-state-filter">State</label>
        <select
          id="task-state-filter"
          value={stateFilter}
          onChange={(event) => {
            setStateFilter(event.target.value);
            void load(filter, event.target.value, overdueOnly);
          }}
        >
          <option value="all">All states</option>
          <option value="open">Open</option>
          <option value="in_progress">In progress</option>
          <option value="done">Done</option>
          <option value="cancelled">Cancelled</option>
        </select>
        <label>
          <input
            type="checkbox"
            checked={overdueOnly}
            onChange={(event) => {
              setOverdueOnly(event.target.checked);
              void load(filter, stateFilter, event.target.checked);
            }}
          />{" "}
          Overdue only
        </label>
      </div>

      <section aria-labelledby="create-task-heading">
        <h2 id="create-task-heading">Create follow-up</h2>
        <form onSubmit={createTask}>
          <label htmlFor="task-title">Title</label>
          <input
            id="task-title"
            value={createForm.title}
            onChange={(event) => setCreateForm({ ...createForm, title: event.target.value })}
            required
            maxLength={200}
          />
          <label htmlFor="task-target">Target contact ID</label>
          <input
            id="task-target"
            value={createForm.target}
            onChange={(event) => setCreateForm({ ...createForm, target: event.target.value })}
            required
          />
          <label htmlFor="task-assignee">Assignee user ID</label>
          <input
            id="task-assignee"
            value={createForm.assigneeUserId}
            onChange={(event) =>
              setCreateForm({ ...createForm, assigneeUserId: event.target.value })
            }
            required
          />
          <label htmlFor="task-due">Due (local time)</label>
          <input
            id="task-due"
            type="datetime-local"
            value={createForm.dueAt}
            onChange={(event) => setCreateForm({ ...createForm, dueAt: event.target.value })}
          />
          <label htmlFor="task-priority">Priority</label>
          <select
            id="task-priority"
            value={createForm.priority}
            onChange={(event) => setCreateForm({ ...createForm, priority: event.target.value })}
          >
            {[1, 2, 3, 4, 5].map((value) => (
              <option key={value} value={String(value)}>
                {value}
              </option>
            ))}
          </select>
          <label htmlFor="task-source-key">Source key</label>
          <input
            id="task-source-key"
            value={createForm.sourceKey}
            onChange={(event) => setCreateForm({ ...createForm, sourceKey: event.target.value })}
            required
            maxLength={200}
          />
          <label htmlFor="task-recurrence">Recurrence</label>
          <select
            id="task-recurrence"
            value={createForm.recurrenceFrequency}
            onChange={(event) =>
              setCreateForm({ ...createForm, recurrenceFrequency: event.target.value })
            }
          >
            <option value="none">Does not repeat</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </select>
          <label htmlFor="task-recurrence-interval">Recurrence interval</label>
          <input
            id="task-recurrence-interval"
            type="number"
            min={1}
            max={365}
            value={createForm.recurrenceInterval}
            onChange={(event) =>
              setCreateForm({ ...createForm, recurrenceInterval: event.target.value })
            }
          />
          <label htmlFor="task-escalation">Escalate after minutes overdue (optional)</label>
          <input
            id="task-escalation"
            type="number"
            min={0}
            value={createForm.escalationMinutes}
            onChange={(event) =>
              setCreateForm({ ...createForm, escalationMinutes: event.target.value })
            }
          />
          <label htmlFor="task-create-reason">Reason</label>
          <input
            id="task-create-reason"
            value={createForm.reason}
            onChange={(event) => setCreateForm({ ...createForm, reason: event.target.value })}
            maxLength={500}
          />
          <button type="submit" disabled={busy}>
            Save task
          </button>
        </form>
      </section>

      <section aria-labelledby="board-heading">
        <h2 id="board-heading">Board</h2>
        {tasks.length === 0 ? <p>No tasks match this view.</p> : null}
        <div className="task-board">
          {boards.map((boardState) => {
            const column = tasks.filter((task) => task.state === boardState);
            return (
              <div key={boardState}>
                <h3>{STATE_LABELS[boardState]}</h3>
                {column.length === 0 ? <p>Empty</p> : null}
                <ul>
                  {column.map((task) => (
                    <li key={task.id}>
                      <strong>{task.title}</strong>{" "}
                      {task.overdue ? <span role="status">Overdue</span> : null}
                      <div>
                        Priority {task.priority} · Due {localTime(task.dueAt)} · Revision{" "}
                        {task.revision}
                        {task.recurrenceFrequency
                          ? ` · Repeats ${task.recurrenceFrequency} every ${task.recurrenceInterval}`
                          : ""}
                        {task.escalationMinutes !== null
                          ? ` · Escalates after ${task.escalationMinutes} min`
                          : ""}
                      </div>
                      <div>
                        Target:{" "}
                        <a href={`/admin/crm?contact=${encodeURIComponent(task.target)}`}>
                          {task.target}
                        </a>{" "}
                        · Assignee {task.assigneeUserId}
                      </div>
                      <button type="button" onClick={() => void openTask(task.id)}>
                        Open
                      </button>{" "}
                      {task.state === "open" ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void changeState(task.id, "in_progress")}
                        >
                          Start
                        </button>
                      ) : null}{" "}
                      {task.state === "open" || task.state === "in_progress" ? (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void changeState(task.id, "done")}
                          >
                            Complete
                          </button>{" "}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void changeState(task.id, "cancelled")}
                          >
                            Cancel
                          </button>
                        </>
                      ) : null}{" "}
                      {task.state === "done" || task.state === "cancelled" ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void changeState(task.id, "open")}
                        >
                          Reopen
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
        <label htmlFor="task-state-reason">State change reason</label>
        <input
          id="task-state-reason"
          value={stateReason}
          onChange={(event) => setStateReason(event.target.value)}
          maxLength={500}
        />
        <p>
          Server clock: {now > 0 ? localTime(now) : "unknown"}. Overdue includes open and
          in-progress tasks whose due time passed.
        </p>
      </section>

      {selected ? (
        <section aria-labelledby="task-detail-heading">
          <h2 id="task-detail-heading">Task detail</h2>
          <p>
            <strong>{selected.task.title}</strong> · {STATE_LABELS[selected.task.state]} · Target{" "}
            <a href={`/admin/crm?contact=${encodeURIComponent(selected.task.target)}`}>
              {selected.task.target}
            </a>
          </p>
          <form onSubmit={assignTask}>
            <h3>Reassign</h3>
            <label htmlFor="assign-user">User ID</label>
            <input
              id="assign-user"
              value={assignForm.userId}
              onChange={(event) => setAssignForm({ ...assignForm, userId: event.target.value })}
              required
            />
            <label htmlFor="assign-due">Due (local time)</label>
            <input
              id="assign-due"
              type="datetime-local"
              value={assignForm.dueAt}
              onChange={(event) => setAssignForm({ ...assignForm, dueAt: event.target.value })}
            />
            <label htmlFor="assign-reason">Reason</label>
            <input
              id="assign-reason"
              value={assignForm.reason}
              onChange={(event) => setAssignForm({ ...assignForm, reason: event.target.value })}
              maxLength={500}
            />
            <button type="submit" disabled={busy}>
              Update assignment
            </button>
          </form>
          <h3>History</h3>
          <ol>
            {selected.changes.map((change) => (
              <li key={change.id}>
                #{change.seq} {change.kind} by {change.actorUserId} at {localTime(change.createdAt)}{" "}
                — {change.reason || "no reason"}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </>
  );
}
