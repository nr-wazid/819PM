import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  LoginFailureInput,
  LoginFailureOutcome,
  LoginThrottleRecord,
  SecurityAlertFilter,
  SecurityAlertRecord,
  SecurityAlertSeverity,
  SecurityAlertState,
  SessionWarningRecord,
} from "./types";

export interface SecuritySession {
  all<T extends Record<string, unknown>>(query: SQL): Promise<T[]>;
  run(query: SQL): Promise<void>;
}

function toNumber(value: unknown, field: string): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.length > 0 && Number.isFinite(Number(value))) {
    return Number(value);
  }
  throw new Error(`Expected numeric database value for ${field}`);
}

function nullableNumber(value: unknown, field: string): number | null {
  return value === null || value === undefined ? null : toNumber(value, field);
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function mapThrottle(row: Record<string, unknown>): LoginThrottleRecord {
  return {
    key: String(row.key),
    failures: toNumber(row.failures, "failures"),
    windowStartedAt: toNumber(row.window_started_at, "window_started_at"),
    lockedUntil: nullableNumber(row.locked_until, "locked_until"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}

const ALERT_COLUMNS = sql`id, rule, fingerprint, severity, state, first_at, last_at, occurrences, acknowledged_at, acknowledged_by, acknowledgement_reason, updated_at, revision`;

function mapAlert(row: Record<string, unknown>): SecurityAlertRecord {
  return {
    id: String(row.id),
    rule: String(row.rule),
    fingerprint: String(row.fingerprint),
    severity: String(row.severity) as SecurityAlertSeverity,
    state: String(row.state) as SecurityAlertState,
    firstAt: toNumber(row.first_at, "first_at"),
    lastAt: toNumber(row.last_at, "last_at"),
    occurrences: toNumber(row.occurrences, "occurrences"),
    acknowledgedAt: nullableNumber(row.acknowledged_at, "acknowledged_at"),
    acknowledgedBy: nullableString(row.acknowledged_by),
    acknowledgementReason: nullableString(row.acknowledgement_reason),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

const WARNING_COLUMNS = sql`id, user_id, kind, alert_id, created_at, acknowledged_at`;

function mapWarning(row: Record<string, unknown>): SessionWarningRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    kind: String(row.kind),
    alertId: nullableString(row.alert_id),
    createdAt: toNumber(row.created_at, "created_at"),
    acknowledgedAt: nullableNumber(row.acknowledged_at, "acknowledged_at"),
  };
}

export function createSecurityOperations(dialect: DatabaseDialect, session: SecuritySession) {
  const getThrottle = async (key: string): Promise<LoginThrottleRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT "key", failures, window_started_at, locked_until, updated_at
      FROM login_throttle WHERE "key" = ${key} LIMIT 1
    `);
    return rows[0] ? mapThrottle(rows[0]) : null;
  };

  const getAlert = async (id: string): Promise<SecurityAlertRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${ALERT_COLUMNS} FROM security_alert WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapAlert(rows[0]) : null;
  };

  return {
    getThrottle,

    async clearLoginFailures(key: string): Promise<void> {
      await session.run(sql`DELETE FROM login_throttle WHERE "key" = ${key}`);
    },

    async recordLoginFailure(input: LoginFailureInput): Promise<LoginFailureOutcome> {
      const existing = await getThrottle(input.throttleKey);
      if (existing && existing.lockedUntil !== null && existing.lockedUntil > input.now) {
        return {
          throttle: existing,
          locked: true,
          thresholdReached: false,
          alert: null,
          alertCreated: false,
          alertReopened: false,
          warning: null,
        };
      }
      let failures: number;
      let windowStartedAt: number;
      let lockedUntil: number | null = null;
      if (!existing) {
        failures = 1;
        windowStartedAt = input.now;
      } else if (existing.lockedUntil !== null && existing.lockedUntil <= input.now) {
        failures = 1;
        windowStartedAt = input.now;
      } else if (input.now - existing.windowStartedAt >= input.windowMs) {
        failures = 1;
        windowStartedAt = input.now;
      } else {
        failures = existing.failures + 1;
        windowStartedAt = existing.windowStartedAt;
        lockedUntil = existing.lockedUntil;
      }
      let thresholdReached = false;
      if (failures >= input.maxFailures) {
        lockedUntil = input.now + input.lockMs;
        thresholdReached = true;
      }
      if (dialect === "postgres") {
        await session.run(sql`
          INSERT INTO login_throttle ("key", failures, window_started_at, locked_until, updated_at)
          VALUES (${input.throttleKey}, ${failures}, ${windowStartedAt}, ${lockedUntil}, ${input.now})
          ON CONFLICT ("key") DO UPDATE SET
            failures = EXCLUDED.failures,
            window_started_at = EXCLUDED.window_started_at,
            locked_until = EXCLUDED.locked_until,
            updated_at = EXCLUDED.updated_at
        `);
      } else {
        await session.run(sql`
          INSERT OR REPLACE INTO login_throttle ("key", failures, window_started_at, locked_until, updated_at)
          VALUES (${input.throttleKey}, ${failures}, ${windowStartedAt}, ${lockedUntil}, ${input.now})
        `);
      }
      const throttle: LoginThrottleRecord = {
        key: input.throttleKey,
        failures,
        windowStartedAt,
        lockedUntil,
        updatedAt: input.now,
      };
      if (!thresholdReached) {
        return {
          throttle,
          locked: lockedUntil !== null && lockedUntil > input.now,
          thresholdReached: false,
          alert: null,
          alertCreated: false,
          alertReopened: false,
          warning: null,
        };
      }

      const existingAlerts = await session.all<Record<string, unknown>>(sql`
        SELECT ${ALERT_COLUMNS} FROM security_alert WHERE fingerprint = ${input.fingerprint} LIMIT 1
      `);
      const existingAlert = existingAlerts[0] ? mapAlert(existingAlerts[0]) : null;
      let alert: SecurityAlertRecord;
      let alertCreated = false;
      let alertReopened = false;
      if (!existingAlert) {
        alertCreated = true;
        const alertId = newId();
        await session.run(sql`
          INSERT INTO security_alert (
            id, rule, fingerprint, severity, state, first_at, last_at, occurrences,
            acknowledged_at, acknowledged_by, acknowledgement_reason, updated_at, revision
          ) VALUES (
            ${alertId}, ${input.rule}, ${input.fingerprint}, ${input.severity}, 'open',
            ${input.now}, ${input.now}, 1, NULL, NULL, NULL, ${input.now}, 1
          )
        `);
        const created = await getAlert(alertId);
        if (!created) throw new Error("Security alert insert failed");
        alert = created;
      } else {
        alertReopened = existingAlert.state === "acknowledged";
        await session.run(sql`
          UPDATE security_alert
          SET occurrences = ${existingAlert.occurrences + 1},
              last_at = ${input.now},
              severity = ${input.severity},
              state = 'open',
              acknowledged_at = ${alertReopened ? null : existingAlert.acknowledgedAt},
              acknowledged_by = ${alertReopened ? null : existingAlert.acknowledgedBy},
              acknowledgement_reason = ${alertReopened ? null : existingAlert.acknowledgementReason},
              updated_at = ${input.now},
              revision = revision + 1
          WHERE id = ${existingAlert.id}
        `);
        const updated = await getAlert(existingAlert.id);
        if (!updated) throw new Error("Security alert update failed");
        alert = updated;
      }

      let warning: SessionWarningRecord | null = null;
      if (input.userId) {
        const warningId = newId();
        await session.run(sql`
          INSERT INTO session_warning (id, user_id, kind, alert_id, created_at, acknowledged_at)
          VALUES (${warningId}, ${input.userId}, 'sign_in_throttled', ${alert.id}, ${input.now}, NULL)
        `);
        const warningRows = await session.all<Record<string, unknown>>(sql`
          SELECT ${WARNING_COLUMNS} FROM session_warning WHERE id = ${warningId} LIMIT 1
        `);
        warning = warningRows[0] ? mapWarning(warningRows[0]) : null;
      }
      return {
        throttle,
        locked: true,
        thresholdReached: true,
        alert,
        alertCreated,
        alertReopened,
        warning,
      };
    },

    async listAlerts(filter: SecurityAlertFilter = {}): Promise<readonly SecurityAlertRecord[]> {
      const conditions: SQL[] = [];
      if (filter.state) conditions.push(sql`state = ${filter.state}`);
      if (filter.severity) conditions.push(sql`severity = ${filter.severity}`);
      if (filter.rule) conditions.push(sql`rule = ${filter.rule}`);
      const where = conditions.length > 0 ? sql`WHERE ${sql.join(conditions, sql` AND `)}` : sql``;
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ALERT_COLUMNS} FROM security_alert ${where}
        ORDER BY last_at DESC, id DESC
      `);
      return rows.map(mapAlert);
    },

    getAlert,

    async acknowledgeAlert(input: {
      alertId: string;
      actorUserId: string;
      reason: string;
      at: number;
    }): Promise<SecurityAlertRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        UPDATE security_alert
        SET state = 'acknowledged',
            acknowledged_at = ${input.at},
            acknowledged_by = ${input.actorUserId},
            acknowledgement_reason = ${input.reason},
            updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.alertId}
        RETURNING ${ALERT_COLUMNS}
      `);
      return rows[0] ? mapAlert(rows[0]) : null;
    },

    async listSessionWarnings(userId: string): Promise<readonly SessionWarningRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${WARNING_COLUMNS} FROM session_warning
        WHERE user_id = ${userId}
        ORDER BY created_at DESC, id DESC
      `);
      return rows.map(mapWarning);
    },

    async acknowledgeSessionWarning(input: {
      warningId: string;
      userId: string;
      at: number;
    }): Promise<SessionWarningRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        UPDATE session_warning
        SET acknowledged_at = COALESCE(acknowledged_at, ${input.at})
        WHERE id = ${input.warningId} AND user_id = ${input.userId}
        RETURNING ${WARNING_COLUMNS}
      `);
      return rows[0] ? mapWarning(rows[0]) : null;
    },
  };
}
