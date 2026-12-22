import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type { DatabaseDialect, MfaUsedCodeInput, MfaUsedCodeKind } from "./types";

export interface MfaSession {
  all<T extends Record<string, unknown>>(query: SQL): Promise<T[]>;
  run(query: SQL): Promise<void>;
}

export function createMfaOperations(dialect: DatabaseDialect, session: MfaSession) {
  const timeValue = (at: number): number | Date => (dialect === "postgres" ? new Date(at) : at);
  return {
    async claimUsedCode(input: MfaUsedCodeInput): Promise<boolean> {
      const rows = await session.all<Record<string, unknown>>(sql`
        INSERT INTO mfa_used_code (id, user_id, kind, code_hash, used_at)
        VALUES (${input.id ?? newId()}, ${input.userId}, ${input.kind}, ${input.codeHash}, ${timeValue(input.at)})
        ON CONFLICT (user_id, kind, code_hash) DO NOTHING
        RETURNING id
      `);
      return rows.length === 1;
    },
    async releaseUsedCode(input: {
      userId: string;
      kind: MfaUsedCodeKind;
      codeHash: string;
    }): Promise<void> {
      await session.run(sql`
        DELETE FROM mfa_used_code
        WHERE user_id = ${input.userId} AND kind = ${input.kind} AND code_hash = ${input.codeHash}
      `);
    },
    async pruneUsedCodes(before: number): Promise<void> {
      await session.run(sql`DELETE FROM mfa_used_code WHERE used_at < ${timeValue(before)}`);
    },
  };
}
