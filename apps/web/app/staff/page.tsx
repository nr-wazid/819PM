"use client";

import { useEffect, useState } from "react";

interface PublicStaffItem {
  resourceId: string;
  name: string;
  publicBio: string | null;
  locationId: string;
  locationName: string;
}

export default function PublicStaffPage() {
  const [loading, setLoading] = useState(true);
  const [staff, setStaff] = useState<PublicStaffItem[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const response = await fetch("/api/v1/public/staff");
        if (!response.ok) {
          if (!cancelled) setError("Staff profiles are unavailable right now.");
          return;
        }
        const data = (await response.json()) as { staff: PublicStaffItem[] };
        if (!cancelled) setStaff(data.staff);
      } catch {
        if (!cancelled) setError("Staff profiles could not be loaded. Reload to try again.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <>
      <h1>Staff</h1>
      <p>
        <a href="/">Back to home</a>
      </p>
      <p>Only team members who opted in to a public profile are shown here.</p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {loading ? (
        <p role="status">Loading staff…</p>
      ) : staff.length === 0 ? (
        <p>No public staff profiles are available.</p>
      ) : (
        <ul>
          {staff.map((person) => (
            <li key={person.resourceId}>
              <h2>{person.name}</h2>
              <p>{person.locationName}</p>
              {person.publicBio ? <p>{person.publicBio}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
