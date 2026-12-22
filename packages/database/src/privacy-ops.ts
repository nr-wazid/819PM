import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  PrivacyChoice,
  PrivacyDecision,
  PrivacyPolicyRecord,
  PrivacySetInput,
  PrivacySetOutcome,
} from "./types";

export interface PrivacySession {
  all<T extends Record<string, unknown>>(query: SQL): Promise<T[]>;
  run(query: SQL): Promise<void>;
}
function toNumber(value: unknown, field: string): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.length > 0 && Number.isFinite(Number(value)))
    return Number(value);
  throw new Error(`Expected numeric database value for ${field}`);
}
export function createPrivacyOperations(dialect: DatabaseDialect, session: PrivacySession) {
  const json = (value: unknown): SQL | string => {
    const serialized = JSON.stringify(value);
    return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
  };
  void json;

  async function currentPolicyVersion(purpose: string): Promise<number | null> {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT version FROM privacy_policy WHERE purpose = ${purpose} ORDER BY version DESC LIMIT 1
    `);
    return rows[0] ? toNumber(rows[0].version, "version") : null;
  }

  return {
    async listPolicies(): Promise<readonly PrivacyPolicyRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT p.purpose, p.version, p.text_ref
        FROM privacy_policy p
        WHERE p.version = (SELECT MAX(p2.version) FROM privacy_policy p2 WHERE p2.purpose = p.purpose)
        ORDER BY p.purpose
      `);
      return rows.map((row) => ({
        purpose: String(row.purpose),
        version: toNumber(row.version, "version"),
        textRef: String(row.text_ref),
      }));
    },

    async getDecision(input: {
      subject: string;
      purpose: string;
      channel: string;
    }): Promise<PrivacyDecision> {
      const version = await currentPolicyVersion(input.purpose);
      if (version === null) {
        return {
          known: false,
          policyVersion: null,
          effective: "denied",
          at: null,
          decisionId: null,
        };
      }
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT p.decision_id, c.choice, c.version, c.at
        FROM preference p
        JOIN consent c ON c.id = p.decision_id
        WHERE p.subject = ${input.subject} AND p.purpose = ${input.purpose} AND p.channel = ${input.channel}
        LIMIT 1
      `);
      const row = rows[0];
      if (!row) {
        return {
          known: true,
          policyVersion: version,
          effective: "denied",
          at: null,
          decisionId: null,
        };
      }
      const consentVersion = toNumber(row.version, "version");
      const choice = String(row.choice) as PrivacyChoice;
      return {
        known: true,
        policyVersion: version,
        effective: choice === "granted" && consentVersion === version ? "granted" : "denied",
        at: toNumber(row.at, "at"),
        decisionId: String(row.decision_id),
      };
    },

    async setPreference(input: PrivacySetInput): Promise<PrivacySetOutcome> {
      if (
        input.subject.trim().length === 0 ||
        input.purpose.trim().length === 0 ||
        input.channel.trim().length === 0
      ) {
        throw new Error("Preference requires subject, purpose and channel");
      }
      if (input.choice !== "granted" && input.choice !== "denied") {
        throw new Error("Invalid preference choice");
      }
      if (!Number.isSafeInteger(input.policyVersion) || input.policyVersion < 1) {
        throw new Error("policyVersion must be a positive integer");
      }
      if (!Number.isSafeInteger(input.at) || input.at < 0) {
        throw new Error("at must be a non-negative integer");
      }
      const version = await currentPolicyVersion(input.purpose);
      if (version === null) return { status: "unknown_purpose" };
      if (version !== input.policyVersion)
        return { status: "stale_policy", currentVersion: version };
      const decisionId = newId();
      await session.run(sql`
        INSERT INTO consent (id, subject, channel, purpose, version, choice, source, at)
        VALUES (${decisionId}, ${input.subject}, ${input.channel}, ${input.purpose}, ${version}, ${input.choice}, ${input.source}, ${input.at})
      `);
      await session.run(sql`
        INSERT INTO preference (subject, purpose, channel, decision_id)
        VALUES (${input.subject}, ${input.purpose}, ${input.channel}, ${decisionId})
        ON CONFLICT (subject, purpose, channel) DO UPDATE SET decision_id = excluded.decision_id
      `);
      return {
        status: "ok",
        decisionId,
        effective: input.choice,
        at: input.at,
        policyVersion: version,
      };
    },
  };
}
