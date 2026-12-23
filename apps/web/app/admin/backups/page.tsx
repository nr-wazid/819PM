"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface BackupRecord {
  id: string;
  snapshotKey: string;
  kind: string;
  destinationRef: string;
  schemaVersion: string;
  cutoffAt: number;
  state: "preparing" | "captured" | "verified" | "failed";
  manifestRef: string;
  recoveryKeyRef: string;
  databaseDigest: string | null;
  databaseBytes: number | null;
  verifiedAt: number | null;
  createdAt: number;
  updatedAt: number;
  revision: number;
}

interface BackupObjectRecord {
  id: string;
  backupId: string;
  blobKey: string;
  digest: string;
  size: number;
  fileRef: string;
  createdAt: number;
}

interface RestoreRecord {
  id: string;
  backupId: string;
  targetRef: string;
  targetStorageBucket: string;
  state: "verifying" | "verified" | "cutover" | "failed";
  report: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
  verifiedAt: number | null;
  cutoverAt: number | null;
  revision: number;
}

interface BackupDetail {
  backup: BackupRecord;
  objects: BackupObjectRecord[];
}

function ageText(at: number): string {
  const delta = Math.max(0, Date.now() - at);
  const minutes = Math.floor(delta / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // use fallback
  }
  return fallback;
}

export default function BackupsAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [details, setDetails] = useState<Record<string, BackupDetail>>({});
  const [restores, setRestores] = useState<RestoreRecord[]>([]);
  const [latestVerified, setLatestVerified] = useState<RestoreRecord | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [destinationRef, setDestinationRef] = useState("manual-backup");
  const [kind] = useState("disaster");
  const [selectedBackupId, setSelectedBackupId] = useState<string | null>(null);
  const [targetRef, setTargetRef] = useState("restore-drill");
  const [targetBucket, setTargetBucket] = useState("service-platform-restore");
  const [cutoverConfirm, setCutoverConfirm] = useState("");
  const [deletionsReconciled, setDeletionsReconciled] = useState(false);
  const [externalEffectsReconciled, setExternalEffectsReconciled] = useState(false);
  const [permissionsReconciled, setPermissionsReconciled] = useState(false);

  const load = useCallback(async () => {
    const [backupResponse, restoreResponse] = await Promise.all([
      fetch("/api/v1/backups", { credentials: "same-origin" }),
      fetch("/api/v1/restores", { credentials: "same-origin" }),
    ]);
    if (!backupResponse.ok) {
      setError(await errorMessage(backupResponse, "Backups could not be loaded."));
      return;
    }
    if (!restoreResponse.ok) {
      setError(await errorMessage(restoreResponse, "Restores could not be loaded."));
      return;
    }
    const backupData = (await backupResponse.json()) as {
      backups: BackupRecord[];
      latestVerifiedRestore: RestoreRecord | null;
    };
    const restoreData = (await restoreResponse.json()) as { restores: RestoreRecord[] };
    setBackups(backupData.backups);
    setLatestVerified(backupData.latestVerifiedRestore);
    setRestores(restoreData.restores);
    const nextDetails: Record<string, BackupDetail> = {};
    for (const backup of backupData.backups) {
      const detailResponse = await fetch(`/api/v1/backups/${backup.id}`, {
        credentials: "same-origin",
      });
      if (detailResponse.ok) {
        nextDetails[backup.id] = (await detailResponse.json()) as BackupDetail;
      }
    }
    setDetails(nextDetails);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function initial() {
      try {
        const sessionResponse = await fetch("/api/auth/get-session", {
          credentials: "same-origin",
        });
        const session = (await sessionResponse.json().catch(() => null)) as {
          user?: { email?: string };
        } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        if (cancelled) return;
        setEmail(session.user.email ?? "");
        await load();
      } catch {
        if (!cancelled)
          setError("Backup data could not be loaded. Check the connection and reload.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void initial();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function createBackup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/backups", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ destinationRef, kind }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Backup could not be captured."));
        return;
      }
      const data = (await response.json()) as { backupId: string; state: string };
      setMessage(
        `Backup ${data.backupId} captured (${data.state}). It is unproven until a restore verifies it.`,
      );
      setDestinationRef(`manual-backup-${Date.now().toString(36)}`);
      await load();
    } catch {
      setError("Backup could not be captured. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function beginRestore(event: FormEvent<HTMLFormElement>, backupId: string) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/backups/${backupId}/restores`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ targetRef, targetStorageBucket: targetBucket }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Restore could not be completed."));
        await load();
        return;
      }
      const data = (await response.json()) as { restore: RestoreRecord };
      setMessage(
        `Restore ${data.restore.id} verified into isolated target ${data.restore.targetRef}. External sends stay disabled until cutover approval.`,
      );
      setCutoverConfirm(data.restore.targetRef);
      await load();
    } catch {
      setError("Restore could not be completed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function approveCutover(restore: RestoreRecord) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/restores/${restore.id}/cutover`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          confirmTarget: cutoverConfirm,
          deletionsReconciled,
          externalEffectsReconciled,
          permissionsReconciled,
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Cutover could not be approved."));
        return;
      }
      setMessage(
        `Cutover approved for ${restore.targetRef}; restored jobs are no longer isolated.`,
      );
      setDeletionsReconciled(false);
      setExternalEffectsReconciled(false);
      setPermissionsReconciled(false);
      await load();
    } catch {
      setError("Cutover could not be approved.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <h1>Backup and recovery</h1>
        <p role="status">Loading backups and restores…</p>
      </>
    );
  }

  const selectedDetail = selectedBackupId ? details[selectedBackupId] : null;

  return (
    <>
      <h1>Backup and recovery</h1>
      <p>
        Disaster backups capture a consistent database snapshot, pinned immutable objects and
        configuration versions, with the recovery-key reference kept separately. Restores target a
        clean host in isolation with external sends disabled until cutover. Signed in as{" "}
        <strong>{email}</strong>.
      </p>
      <p className="notice">
        <strong>Different from portable business export:</strong> disaster backup restores the whole
        installation for recovery. Portable business export arrives with M58.C and is not available
        here. Scheduled off-host copies and retention rotation are M58.B and remain manual in M58.A.
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="status" role="status">
          {message}
        </p>
      ) : null}
      <section aria-labelledby="latest-recovery-heading">
        <h2 id="latest-recovery-heading">Latest proven recovery point</h2>
        {latestVerified ? (
          <p>
            Restore <strong>{latestVerified.id}</strong> verified at{" "}
            {latestVerified.verifiedAt === null
              ? "unknown"
              : new Date(latestVerified.verifiedAt).toISOString()}{" "}
            ({ageText(latestVerified.verifiedAt ?? 0)}) into target{" "}
            <strong>{latestVerified.targetRef}</strong> (bucket {latestVerified.targetStorageBucket}
            ). State: {latestVerified.state}.{" "}
            {latestVerified.state === "verified"
              ? "Isolated — external sends disabled until cutover."
              : "Cutover approved."}
          </p>
        ) : (
          <p className="error" role="alert">
            No verified restore yet. Captured backups remain unproven until restored.
          </p>
        )}
      </section>

      <section aria-labelledby="create-backup-heading">
        <h2 id="create-backup-heading">Capture a disaster backup</h2>
        <form onSubmit={createBackup}>
          <label>
            Destination reference (new directory under backup root)
            <input
              value={destinationRef}
              onChange={(event) => setDestinationRef(event.target.value)}
            />
          </label>{" "}
          <label>
            Kind
            <select value={kind} disabled>
              <option value="disaster">Disaster backup (full database + objects)</option>
            </select>
          </label>{" "}
          <button type="submit" disabled={busy || destinationRef.trim().length === 0}>
            Capture backup
          </button>
        </form>
        <p>
          The recovery key is supplied separately through the configured reference{" "}
          <code>{backups[0]?.recoveryKeyRef ?? "env:BACKUP_RECOVERY_KEY"}</code>; it is never copied
          into the backup or HTML.
        </p>
      </section>

      <section aria-labelledby="backups-heading">
        <h2 id="backups-heading">Backups</h2>
        {backups.length === 0 ? <p>No backups captured yet.</p> : null}
        {backups.map((backup) => {
          const detail = details[backup.id];
          return (
            <article key={backup.id} aria-label={`Backup ${backup.id}`}>
              <h3>
                {backup.destinationRef} · {backup.state}
              </h3>
              <p>
                Backup <code>{backup.id}</code> ·{" "}
                {backup.kind === "disaster" ? "disaster recovery" : backup.kind} · schema{" "}
                {backup.schemaVersion} · cutoff {new Date(backup.cutoffAt).toISOString()} (
                {ageText(backup.cutoffAt)}) · revision {backup.revision}
              </p>
              <p>
                Destination {backup.destinationRef} · manifest <code>{backup.manifestRef}</code> ·
                database {backup.databaseBytes ?? "?"} bytes · digest{" "}
                <code>{backup.databaseDigest?.slice(0, 16) ?? "pending"}</code> · recovery ref{" "}
                <code>{backup.recoveryKeyRef}</code>
              </p>
              <p>
                {backup.state === "captured"
                  ? "Unproven: restore into a clean target to verify."
                  : backup.state === "verified"
                    ? `Verified by restore at ${backup.verifiedAt === null ? "?" : new Date(backup.verifiedAt).toISOString()}.`
                    : backup.state === "failed"
                      ? "Capture failed; no proven recovery point from this attempt."
                      : "Capture in progress."}
              </p>
              <button type="button" disabled={busy} onClick={() => setSelectedBackupId(backup.id)}>
                Inspect manifest objects
              </button>
              {selectedDetail?.backup.id === backup.id ? (
                <div>
                  <h4>Pinned objects ({selectedDetail.objects.length})</h4>
                  <ul>
                    {selectedDetail.objects.map((object) => (
                      <li key={object.id}>
                        <code>{object.blobKey}</code> · digest {object.digest.slice(0, 16)}… ·{" "}
                        {object.size} bytes · file <code>{object.fileRef}</code>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {backup.state === "captured" || backup.state === "verified" ? (
                <form onSubmit={(event) => void beginRestore(event, backup.id)}>
                  <label>
                    Clean restore target reference
                    <input
                      value={targetRef}
                      onChange={(event) => setTargetRef(event.target.value)}
                    />
                  </label>{" "}
                  <label>
                    Clean target storage bucket
                    <input
                      value={targetBucket}
                      onChange={(event) => setTargetBucket(event.target.value)}
                    />
                  </label>{" "}
                  <button type="submit" disabled={busy}>
                    Verify restore into isolated target
                  </button>
                </form>
              ) : null}
            </article>
          );
        })}
      </section>

      <section aria-labelledby="restores-heading">
        <h2 id="restores-heading">Restore drills and cutover</h2>
        {restores.length === 0 ? <p>No restore drills yet.</p> : null}
        {restores.map((restore) => (
          <article key={restore.id} aria-label={`Restore ${restore.id}`}>
            <h3>
              {restore.targetRef} · {restore.state}
            </h3>
            <p>
              Restore <code>{restore.id}</code> of backup <code>{restore.backupId}</code> · bucket{" "}
              {restore.targetStorageBucket} · verified{" "}
              {restore.verifiedAt === null ? "not yet" : new Date(restore.verifiedAt).toISOString()}{" "}
              · cutover{" "}
              {restore.cutoverAt === null ? "not yet" : new Date(restore.cutoverAt).toISOString()}
            </p>
            <p>
              Report: {String(restore.report.stage ?? "unknown")} · isolated{" "}
              {String(restore.report.isolated ?? false)} · sends disabled{" "}
              {String(restore.report.sendsDisabled ?? false)}
              {restore.report.errorCode ? ` · error ${String(restore.report.errorCode)}` : ""}
            </p>
            {restore.state === "verified" ? (
              <div>
                <h4>Cutover checklist for {restore.targetRef}</h4>
                <label>
                  Confirm target name
                  <input
                    value={cutoverConfirm}
                    onChange={(event) => setCutoverConfirm(event.target.value)}
                    placeholder={restore.targetRef}
                  />
                </label>{" "}
                <label>
                  <input
                    type="checkbox"
                    checked={deletionsReconciled}
                    onChange={(event) => setDeletionsReconciled(event.target.checked)}
                  />
                  Post-snapshot deletions and withdrawals reconciled
                </label>{" "}
                <label>
                  <input
                    type="checkbox"
                    checked={externalEffectsReconciled}
                    onChange={(event) => setExternalEffectsReconciled(event.target.checked)}
                  />
                  External effects reconciled; settled operations will not resend
                </label>{" "}
                <label>
                  <input
                    type="checkbox"
                    checked={permissionsReconciled}
                    onChange={(event) => setPermissionsReconciled(event.target.checked)}
                  />
                  Grants, revocations and permissions reviewed
                </label>{" "}
                <button type="button" disabled={busy} onClick={() => void approveCutover(restore)}>
                  Approve cutover for {restore.targetRef}
                </button>
              </div>
            ) : null}
          </article>
        ))}
      </section>
    </>
  );
}
