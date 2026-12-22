declare module "bun:sqlite" {
  export interface RunResult {
    changes: number;
    lastInsertRowid: number | bigint;
  }

  export interface Statement<Result = unknown> {
    run(...params: unknown[]): RunResult;
    get(...params: unknown[]): Result | null;
    all(...params: unknown[]): Result[];
  }

  export class Database {
    constructor(
      filename?: string,
      options?: { create?: boolean; readonly?: boolean; readwrite?: boolean },
    );
    exec(sql: string): void;
    query<Result = unknown>(sql: string): Statement<Result>;
    prepare<Result = unknown>(sql: string): Statement<Result>;
    run<Result = unknown>(sql: string, ...params: unknown[]): RunResult;
    get<Result = unknown>(sql: string, ...params: unknown[]): Result | null;
    all<Result = unknown>(sql: string, ...params: unknown[]): Result[];
    close(): void;
    serialize(): Uint8Array;
    transaction<Args extends unknown[], Result>(
      fn: (...args: Args) => Result,
    ): (...args: Args) => Result;
  }
}
