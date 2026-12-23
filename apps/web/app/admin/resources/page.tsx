"use client";

import type { ResourceListResponse, ResourceView } from "@sbp/contracts";
import { type FormEvent, useCallback, useEffect, useState } from "react";

interface ScheduleResponse {
  resourceId: string;
  zone: string;
  from: string;
  to: string;
  hoursConfigured: boolean;
  intervals: Array<{
    date: string;
    start: number;
    end: number;
    startLocal: string;
    endLocal: string;
  }>;
  blocks: Array<{ sourceKey: string; start: number; end: number }>;
  conflicts: Array<{ sourceKey: string; start: number; end: number }>;
}

interface AllocationResponse {
  allocated: boolean;
  durationMinutes: number;
  requirements: Array<{ kind: string; units: number }>;
  allocations: Array<{
    kind: string;
    units: number;
    resource: { id: string; name: string; kind: string; capacity: number };
  }>;
  missingKinds: string[];
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // fallback
  }
  return fallback;
}

function localDateInput(value: Date): string {
  const offset = value.getTimezoneOffset() * 60_000;
  return new Date(value.getTime() - offset).toISOString().slice(0, 10);
}

function localTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function ResourcesAdminPage() {
  const [loading, setLoading] = useState(true);
  const [resources, setResources] = useState<ResourceView[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [createForm, setCreateForm] = useState({
    kind: "staff",
    name: "",
    locationId: "",
    capacity: "1",
    userId: "",
    publicBio: "",
    publicVisible: false,
  });
  const [updateForm, setUpdateForm] = useState({
    resourceId: "",
    name: "",
    capacity: "",
    enabled: true,
  });
  const [qualificationForm, setQualificationForm] = useState({
    resourceId: "",
    serviceId: "",
  });
  const [requirementForm, setRequirementForm] = useState({
    serviceId: "",
    locationId: "",
    requirements: '[{"kind":"staff","units":1},{"kind":"room","units":1}]',
  });
  const [rosterForm, setRosterForm] = useState({
    resourceId: "",
    zone: "Europe/London",
    rules: '[{"weekdays":[1,2,3,4,5],"start":"09:00","end":"17:00","effectiveFrom":"2026-01-01"}]',
    blocks: "[]",
  });
  const [scheduleQuery, setScheduleQuery] = useState({
    resourceId: "",
    from: localDateInput(new Date()),
    to: localDateInput(new Date(Date.now() + 6 * 86_400_000)),
  });
  const [schedule, setSchedule] = useState<ScheduleResponse | null>(null);
  const [allocationForm, setAllocationForm] = useState({
    locationId: "",
    serviceId: "",
    start: "",
    end: "",
  });
  const [allocation, setAllocation] = useState<AllocationResponse | null>(null);

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/resources", { credentials: "same-origin" });
    if (response.status === 401) {
      window.location.assign("/sign-in");
      return;
    }
    if (!response.ok) {
      setError(await errorMessage(response, "Resources could not be loaded."));
      return;
    }
    const data = (await response.json()) as ResourceListResponse;
    setResources(data.resources);
    setError("");
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function initial() {
      try {
        const sessionResponse = await fetch("/api/auth/get-session", {
          credentials: "same-origin",
        });
        const session = (await sessionResponse.json().catch(() => null)) as {
          user?: { id?: string };
        } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        if (cancelled) return;
        setCreateForm((current) => ({
          ...current,
          userId: current.userId || (session.user?.id ?? ""),
        }));
        await load();
      } catch {
        if (!cancelled) setError("Resources could not be loaded. Check the connection and reload.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void initial();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function createResource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/resources", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: createForm.kind,
          name: createForm.name,
          locationId: createForm.locationId,
          capacity: Number(createForm.capacity),
          ...(createForm.kind === "staff"
            ? {
                staff: {
                  ...(createForm.userId.trim() ? { userId: createForm.userId.trim() } : {}),
                  ...(createForm.publicBio.trim() ? { publicBio: createForm.publicBio } : {}),
                  publicVisible: createForm.publicVisible,
                },
              }
            : {}),
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "The resource could not be created."));
        return;
      }
      setMessage("Resource created.");
      setCreateForm((current) => ({ ...current, name: "", publicBio: "" }));
      await load();
    } catch {
      setError("The resource could not be created. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function updateResource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/resources/${encodeURIComponent(updateForm.resourceId)}`,
        {
          method: "PUT",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ...(updateForm.name.trim() ? { name: updateForm.name } : {}),
            ...(updateForm.capacity.trim() ? { capacity: Number(updateForm.capacity) } : {}),
            enabled: updateForm.enabled,
          }),
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "The resource could not be updated."));
        return;
      }
      setMessage("Resource updated.");
      await load();
    } catch {
      setError("The resource could not be updated. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function addQualification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/resources/${encodeURIComponent(qualificationForm.resourceId)}/qualifications`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ serviceId: qualificationForm.serviceId }),
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "The qualification could not be added."));
        return;
      }
      setMessage("Qualification saved.");
      await load();
    } catch {
      setError("The qualification could not be added. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function saveRequirements(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const requirements = JSON.parse(requirementForm.requirements) as unknown;
      const response = await fetch(
        `/api/v1/catalog/services/${encodeURIComponent(requirementForm.serviceId)}/offerings/${encodeURIComponent(requirementForm.locationId)}/requirements`,
        {
          method: "PUT",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ requirements }),
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "The requirements could not be saved."));
        return;
      }
      setMessage("Offering requirements saved.");
    } catch {
      setError("Requirements must be a valid JSON array of {kind, units}.");
    } finally {
      setBusy(false);
    }
  }

  async function saveRoster(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const rules = JSON.parse(rosterForm.rules) as unknown;
      const blocks = JSON.parse(rosterForm.blocks) as unknown;
      const response = await fetch(
        `/api/v1/resources/${encodeURIComponent(rosterForm.resourceId)}/shifts`,
        {
          method: "PUT",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ zone: rosterForm.zone, rules, blocks }),
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "The roster could not be saved."));
        return;
      }
      const data = (await response.json()) as {
        version: number;
        conflicts: Array<{ sourceKey: string }>;
      };
      setMessage(`Roster version ${data.version} saved with ${data.conflicts.length} conflict(s).`);
      await load();
    } catch {
      setError("Roster rules and blocks must be valid JSON arrays.");
    } finally {
      setBusy(false);
    }
  }

  async function loadSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const params = new URLSearchParams({
        from: scheduleQuery.from,
        to: scheduleQuery.to,
      });
      const response = await fetch(
        `/api/v1/resources/${encodeURIComponent(scheduleQuery.resourceId)}/schedule?${params.toString()}`,
        { credentials: "same-origin" },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "The schedule could not be loaded."));
        setSchedule(null);
        return;
      }
      setSchedule((await response.json()) as ScheduleResponse);
    } catch {
      setError("The schedule could not be loaded. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function previewAllocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const start = new Date(allocationForm.start).getTime();
      const end = new Date(allocationForm.end).getTime();
      const response = await fetch("/api/v1/resources/allocations", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          locationId: allocationForm.locationId,
          serviceId: allocationForm.serviceId,
          start,
          end,
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Allocation preview failed."));
        setAllocation(null);
        return;
      }
      setAllocation((await response.json()) as AllocationResponse);
    } catch {
      setError("Allocation preview failed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <h1>Resources and roster</h1>
        <p role="status">Loading resources…</p>
      </>
    );
  }

  const scheduleDates = schedule
    ? Array.from({ length: 7 }, (_, index) => {
        const date = new Date(`${schedule.from}T12:00:00`);
        date.setDate(date.getDate() + index);
        return date.toISOString().slice(0, 10);
      })
    : [];

  return (
    <>
      <h1>Resources and roster</h1>
      <p>
        Staff, rooms, chairs and equipment by location with qualifications, capacity, shifts,
        breaks, holidays and imported busy intervals.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/account">Account and devices</a> ·{" "}
        <a href="/admin/catalog">Catalog</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}

      <section aria-labelledby="resource-list-heading">
        <h2 id="resource-list-heading">Resource list</h2>
        {resources.length === 0 ? <p>No resources yet.</p> : null}
        <ul>
          {resources.map((resource) => (
            <li key={resource.id}>
              <strong>{resource.name}</strong> ({resource.kind}, capacity {resource.capacity}) ·{" "}
              {resource.locationId} · {resource.enabled ? "Enabled" : "Disabled"} · roster v
              {resource.rosterVersion}
              {resource.staff
                ? ` · staff user ${resource.staff.userId ?? "unlinked"} · public ${
                    resource.staff.publicVisible ? "yes" : "no"
                  }`
                : ""}
              {resource.staff?.publicBio ? ` · bio: ${resource.staff.publicBio}` : ""}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="create-resource-heading">
        <h2 id="create-resource-heading">Create resource</h2>
        <form onSubmit={createResource}>
          <label htmlFor="resource-kind">Kind</label>
          <select
            id="resource-kind"
            value={createForm.kind}
            onChange={(event) => setCreateForm({ ...createForm, kind: event.target.value })}
          >
            <option value="staff">Staff</option>
            <option value="room">Room</option>
            <option value="chair">Chair</option>
            <option value="equipment">Equipment</option>
          </select>
          <label htmlFor="resource-name">Name</label>
          <input
            id="resource-name"
            value={createForm.name}
            onChange={(event) => setCreateForm({ ...createForm, name: event.target.value })}
            required
          />
          <label htmlFor="resource-location">Location ID</label>
          <input
            id="resource-location"
            value={createForm.locationId}
            onChange={(event) => setCreateForm({ ...createForm, locationId: event.target.value })}
            required
          />
          <label htmlFor="resource-capacity">Capacity</label>
          <input
            id="resource-capacity"
            type="number"
            min={1}
            value={createForm.capacity}
            onChange={(event) => setCreateForm({ ...createForm, capacity: event.target.value })}
            required
          />
          {createForm.kind === "staff" ? (
            <>
              <label htmlFor="resource-user">Linked user ID (optional)</label>
              <input
                id="resource-user"
                value={createForm.userId}
                onChange={(event) => setCreateForm({ ...createForm, userId: event.target.value })}
              />
              <label htmlFor="resource-bio">Public bio (only when opted in)</label>
              <textarea
                id="resource-bio"
                value={createForm.publicBio}
                onChange={(event) =>
                  setCreateForm({ ...createForm, publicBio: event.target.value })
                }
                maxLength={500}
              />
              <label>
                <input
                  type="checkbox"
                  checked={createForm.publicVisible}
                  onChange={(event) =>
                    setCreateForm({ ...createForm, publicVisible: event.target.checked })
                  }
                />{" "}
                Show profile on public staff page
              </label>
            </>
          ) : null}
          <button type="submit" disabled={busy}>
            Create resource
          </button>
        </form>
      </section>

      <section aria-labelledby="update-resource-heading">
        <h2 id="update-resource-heading">Update resource</h2>
        <form onSubmit={updateResource}>
          <label htmlFor="update-resource-id">Resource ID</label>
          <input
            id="update-resource-id"
            value={updateForm.resourceId}
            onChange={(event) => setUpdateForm({ ...updateForm, resourceId: event.target.value })}
            required
          />
          <label htmlFor="update-resource-name">New name</label>
          <input
            id="update-resource-name"
            value={updateForm.name}
            onChange={(event) => setUpdateForm({ ...updateForm, name: event.target.value })}
          />
          <label htmlFor="update-resource-capacity">New capacity</label>
          <input
            id="update-resource-capacity"
            type="number"
            min={1}
            value={updateForm.capacity}
            onChange={(event) => setUpdateForm({ ...updateForm, capacity: event.target.value })}
          />
          <label>
            <input
              type="checkbox"
              checked={updateForm.enabled}
              onChange={(event) => setUpdateForm({ ...updateForm, enabled: event.target.checked })}
            />{" "}
            Enabled
          </label>
          <button type="submit" disabled={busy}>
            Save resource
          </button>
        </form>
      </section>

      <section aria-labelledby="qualification-heading">
        <h2 id="qualification-heading">Qualification</h2>
        <form onSubmit={addQualification}>
          <label htmlFor="qualification-resource">Staff resource ID</label>
          <input
            id="qualification-resource"
            value={qualificationForm.resourceId}
            onChange={(event) =>
              setQualificationForm({ ...qualificationForm, resourceId: event.target.value })
            }
            required
          />
          <label htmlFor="qualification-service">Offering service ID</label>
          <input
            id="qualification-service"
            value={qualificationForm.serviceId}
            onChange={(event) =>
              setQualificationForm({ ...qualificationForm, serviceId: event.target.value })
            }
            required
          />
          <button type="submit" disabled={busy}>
            Add qualification
          </button>
        </form>
      </section>

      <section aria-labelledby="requirements-heading">
        <h2 id="requirements-heading">Offering resource requirements</h2>
        <form onSubmit={saveRequirements}>
          <label htmlFor="requirement-service">Service ID</label>
          <input
            id="requirement-service"
            value={requirementForm.serviceId}
            onChange={(event) =>
              setRequirementForm({ ...requirementForm, serviceId: event.target.value })
            }
            required
          />
          <label htmlFor="requirement-location">Location ID</label>
          <input
            id="requirement-location"
            value={requirementForm.locationId}
            onChange={(event) =>
              setRequirementForm({ ...requirementForm, locationId: event.target.value })
            }
            required
          />
          <label htmlFor="requirement-json">Requirements JSON</label>
          <textarea
            id="requirement-json"
            value={requirementForm.requirements}
            onChange={(event) =>
              setRequirementForm({ ...requirementForm, requirements: event.target.value })
            }
          />
          <button type="submit" disabled={busy}>
            Save requirements
          </button>
        </form>
      </section>

      <section aria-labelledby="roster-heading">
        <h2 id="roster-heading">Shifts and busy intervals</h2>
        <form onSubmit={saveRoster}>
          <label htmlFor="roster-resource">Resource ID</label>
          <input
            id="roster-resource"
            value={rosterForm.resourceId}
            onChange={(event) => setRosterForm({ ...rosterForm, resourceId: event.target.value })}
            required
          />
          <label htmlFor="roster-zone">Zone (IANA)</label>
          <input
            id="roster-zone"
            value={rosterForm.zone}
            onChange={(event) => setRosterForm({ ...rosterForm, zone: event.target.value })}
            required
          />
          <label htmlFor="roster-rules">Shift rules JSON</label>
          <textarea
            id="roster-rules"
            value={rosterForm.rules}
            onChange={(event) => setRosterForm({ ...rosterForm, rules: event.target.value })}
          />
          <label htmlFor="roster-blocks">Busy blocks JSON (stable sourceKey)</label>
          <textarea
            id="roster-blocks"
            value={rosterForm.blocks}
            onChange={(event) => setRosterForm({ ...rosterForm, blocks: event.target.value })}
          />
          <button type="submit" disabled={busy}>
            Save roster
          </button>
        </form>
      </section>

      <section aria-labelledby="schedule-heading">
        <h2 id="schedule-heading">Schedule preview</h2>
        <form onSubmit={loadSchedule}>
          <label htmlFor="schedule-resource">Resource ID</label>
          <input
            id="schedule-resource"
            value={scheduleQuery.resourceId}
            onChange={(event) =>
              setScheduleQuery({ ...scheduleQuery, resourceId: event.target.value })
            }
            required
          />
          <label htmlFor="schedule-from">From</label>
          <input
            id="schedule-from"
            type="date"
            value={scheduleQuery.from}
            onChange={(event) => setScheduleQuery({ ...scheduleQuery, from: event.target.value })}
          />
          <label htmlFor="schedule-to">To</label>
          <input
            id="schedule-to"
            type="date"
            value={scheduleQuery.to}
            onChange={(event) => setScheduleQuery({ ...scheduleQuery, to: event.target.value })}
          />
          <button type="submit" disabled={busy}>
            Load schedule
          </button>
        </form>
        {schedule ? (
          <>
            <p>
              Zone {schedule.zone} · {schedule.intervals.length} effective interval(s) · hours{" "}
              {schedule.hoursConfigured ? "configured" : "not configured"} ·{" "}
              {schedule.conflicts.length} conflict(s) with busy blocks
            </p>
            <div className="week-calendar">
              {scheduleDates.map((date) => (
                <div key={date}>
                  <h3>{date}</h3>
                  <ul>
                    {schedule.intervals
                      .filter((interval) => interval.date === date)
                      .map((interval) => (
                        <li key={`${interval.start}-${interval.end}`}>
                          {interval.startLocal}–{interval.endLocal}
                        </li>
                      ))}
                  </ul>
                </div>
              ))}
            </div>
            <table>
              <caption>List view</caption>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Start</th>
                  <th>End</th>
                  <th>Local</th>
                </tr>
              </thead>
              <tbody>
                {schedule.intervals.map((interval) => (
                  <tr key={`${interval.start}-${interval.end}`}>
                    <td>{interval.date}</td>
                    <td>{localTime(interval.start)}</td>
                    <td>{localTime(interval.end)}</td>
                    <td>
                      {interval.startLocal}–{interval.endLocal}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {schedule.blocks.length > 0 ? (
              <>
                <h3>Imported busy intervals</h3>
                <ul>
                  {schedule.blocks.map((block) => (
                    <li key={block.sourceKey}>
                      {block.sourceKey}: {localTime(block.start)}–{localTime(block.end)}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {schedule.conflicts.length > 0 ? (
              <>
                <h3>Roster conflicts</h3>
                <ul>
                  {schedule.conflicts.map((conflict) => (
                    <li key={`${conflict.sourceKey}-${conflict.start}`}>
                      {conflict.sourceKey}: {localTime(conflict.start)}–{localTime(conflict.end)}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </>
        ) : null}
      </section>

      <section aria-labelledby="allocation-heading">
        <h2 id="allocation-heading">Allocation preview</h2>
        <p>
          Checks qualified enabled resources at the location against capacity, shifts, holidays,
          breaks and busy intervals.
        </p>
        <form onSubmit={previewAllocation}>
          <label htmlFor="allocation-location">Location ID</label>
          <input
            id="allocation-location"
            value={allocationForm.locationId}
            onChange={(event) =>
              setAllocationForm({ ...allocationForm, locationId: event.target.value })
            }
            required
          />
          <label htmlFor="allocation-service">Service ID</label>
          <input
            id="allocation-service"
            value={allocationForm.serviceId}
            onChange={(event) =>
              setAllocationForm({ ...allocationForm, serviceId: event.target.value })
            }
            required
          />
          <label htmlFor="allocation-start">Start (local time)</label>
          <input
            id="allocation-start"
            type="datetime-local"
            value={allocationForm.start}
            onChange={(event) =>
              setAllocationForm({ ...allocationForm, start: event.target.value })
            }
            required
          />
          <label htmlFor="allocation-end">End (local time)</label>
          <input
            id="allocation-end"
            type="datetime-local"
            value={allocationForm.end}
            onChange={(event) => setAllocationForm({ ...allocationForm, end: event.target.value })}
            required
          />
          <button type="submit" disabled={busy}>
            Preview allocation
          </button>
        </form>
        {allocation ? (
          <div role="status">
            <p>
              {allocation.allocated
                ? `Allocated for ${allocation.durationMinutes} minute(s).`
                : `Not allocated. Missing resource kinds: ${
                    allocation.missingKinds.join(", ") || "none"
                  }`}
            </p>
            <ul>
              {allocation.allocations.map((entry) => (
                <li key={entry.kind}>
                  {entry.kind} × {entry.units}: {entry.resource.name} ({entry.resource.id}, capacity{" "}
                  {entry.resource.capacity})
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>
    </>
  );
}
