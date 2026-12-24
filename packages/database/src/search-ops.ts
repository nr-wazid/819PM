import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  SearchAudience,
  SearchIndexStateRecord,
  SearchRowRecord,
} from "./types";

export interface SearchSession {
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
function toJson<T>(value: unknown): T {
  return typeof value === "string" ? (JSON.parse(value) as T) : (value as T);
}
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}

const STATE_COLUMNS = sql`audience, active_generation, updated_at`;
const ROW_COLUMNS = sql`audience, subject, locale, generation, projection, updated_at`;

function mapState(row: Record<string, unknown>): SearchIndexStateRecord {
  return {
    audience: String(row.audience) as SearchAudience,
    activeGeneration: toNumber(row.active_generation, "active_generation"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}
function mapRow(row: Record<string, unknown>): SearchRowRecord {
  return {
    audience: String(row.audience) as SearchAudience,
    subject: String(row.subject),
    locale: String(row.locale),
    generation: toNumber(row.generation, "generation"),
    projection: toJson<Record<string, unknown>>(row.projection),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}

export function createSearchOperations(dialect: DatabaseDialect, session: SearchSession) {
  const getState = async (audience: SearchAudience): Promise<SearchIndexStateRecord> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${STATE_COLUMNS} FROM search_index_state WHERE audience = ${audience} LIMIT 1
    `);
    const row = rows[0];
    if (!row) throw new Error(`Search index state for ${audience} is missing`);
    return mapState(row);
  };

  const upsertRowStatement = async (input: {
    audience: SearchAudience;
    subject: string;
    locale: string;
    generation: number;
    projection: Record<string, unknown>;
    at: number;
  }): Promise<void> => {
    await session.run(sql`
      INSERT INTO search_row (
        audience, subject, locale, generation, projection, updated_at
      ) VALUES (
        ${input.audience}, ${input.subject}, ${input.locale}, ${input.generation},
        ${jsonValue(dialect, input.projection)}, ${input.at}
      )
      ON CONFLICT (audience, subject, locale, generation)
      DO UPDATE SET projection = excluded.projection, updated_at = excluded.updated_at
    `);
  };

  return {
    getIndexState: getState,
    async ensureActiveGeneration(input: { audience: SearchAudience; at: number }): Promise<number> {
      const state = await getState(input.audience);
      if (state.activeGeneration > 0) return state.activeGeneration;
      await session.run(sql`
        UPDATE search_index_state
        SET active_generation = 1, updated_at = ${input.at}
        WHERE audience = ${input.audience}
      `);
      return 1;
    },
    async listRows(input: {
      audience: SearchAudience;
      generation: number;
      locale: string;
    }): Promise<readonly SearchRowRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ROW_COLUMNS} FROM search_row
        WHERE audience = ${input.audience}
          AND generation = ${input.generation}
          AND locale = ${input.locale}
        ORDER BY subject ASC, locale ASC
      `);
      return rows.map(mapRow);
    },
    async replaceGeneration(input: {
      audience: SearchAudience;
      generation: number;
      rows: readonly {
        readonly subject: string;
        readonly locale: string;
        readonly projection: Record<string, unknown>;
      }[];
      at: number;
    }): Promise<{ previousGeneration: number; activeGeneration: number }> {
      if (!Number.isSafeInteger(input.generation) || input.generation < 1) {
        throw new Error("Search generation must be a positive integer");
      }
      const state = await getState(input.audience);
      for (const row of input.rows) {
        await upsertRowStatement({
          audience: input.audience,
          subject: row.subject,
          locale: row.locale,
          generation: input.generation,
          projection: row.projection,
          at: input.at,
        });
      }
      await session.run(sql`
        UPDATE search_index_state
        SET active_generation = ${input.generation}, updated_at = ${input.at}
        WHERE audience = ${input.audience}
      `);
      await session.run(sql`
        DELETE FROM search_row
        WHERE audience = ${input.audience} AND generation < ${input.generation}
      `);
      return {
        previousGeneration: state.activeGeneration,
        activeGeneration: input.generation,
      };
    },
    async upsertRow(input: {
      audience: SearchAudience;
      subject: string;
      locale: string;
      generation: number;
      projection: Record<string, unknown>;
      at: number;
    }): Promise<void> {
      await upsertRowStatement(input);
    },
    async deleteRow(input: {
      audience: SearchAudience;
      subject: string;
      locale: string;
      generation: number;
    }): Promise<void> {
      await session.run(sql`
        DELETE FROM search_row
        WHERE audience = ${input.audience}
          AND subject = ${input.subject}
          AND locale = ${input.locale}
          AND generation = ${input.generation}
      `);
    },
    async deleteRowsForSubject(input: {
      audience: SearchAudience;
      subject: string;
    }): Promise<number> {
      const countRows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM search_row
        WHERE audience = ${input.audience} AND subject = ${input.subject}
      `);
      const count = Number(countRows[0]?.count ?? 0);
      if (count > 0) {
        await session.run(sql`
          DELETE FROM search_row
          WHERE audience = ${input.audience} AND subject = ${input.subject}
        `);
      }
      return count;
    },
    async incrementZeroResult(input: {
      day: string;
      scope: SearchAudience;
      at: number;
    }): Promise<void> {
      await session.run(sql`
        INSERT INTO search_zero_result (day, scope, count, updated_at)
        VALUES (${input.day}, ${input.scope}, 1, ${input.at})
        ON CONFLICT (day, scope)
        DO UPDATE SET count = search_zero_result.count + 1, updated_at = excluded.updated_at
      `);
    },
    async incrementMetric(input: {
      day: string;
      termKey: string;
      scope: SearchAudience;
      resultsDelta: number;
      clicksDelta: number;
      at: number;
    }): Promise<void> {
      const existing = await session.all<Record<string, unknown>>(sql`
        SELECT results, clicks FROM search_metric
        WHERE day = ${input.day} AND term_key = ${input.termKey} AND scope = ${input.scope}
        LIMIT 1
      `);
      if (existing[0]) {
        const results = toNumber(existing[0].results, "results") + input.resultsDelta;
        const clicks = toNumber(existing[0].clicks, "clicks") + input.clicksDelta;
        await session.run(sql`
          UPDATE search_metric
          SET results = ${results}, clicks = ${clicks}, updated_at = ${input.at}
          WHERE day = ${input.day} AND term_key = ${input.termKey} AND scope = ${input.scope}
        `);
      } else {
        await session.run(sql`
          INSERT INTO search_metric (day, term_key, scope, results, clicks, updated_at)
          VALUES (
            ${input.day}, ${input.termKey}, ${input.scope}, ${input.resultsDelta},
            ${input.clicksDelta}, ${input.at}
          )
        `);
      }
    },
  };
}
