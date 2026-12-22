import { describe, expect, it } from "vitest";
import {
  APP_COMPATIBILITY,
  CURRENT_SCHEMA_LEVEL,
  checksumSql,
  listMigrations,
  planMigrations,
  splitSqlStatements,
} from "../src/migrations";

describe("K02 migration planning", () => {
  it("lists contiguous dialect migrations with stable checksums", () => {
    for (const dialect of ["sqlite", "postgres"] as const) {
      const migrations = listMigrations(dialect);
      expect(migrations.length).toBeGreaterThan(0);
      expect(migrations.map((migration) => migration.ordinal)).toEqual(
        migrations.map((_, index) => index),
      );
      expect(migrations.length).toBe(CURRENT_SCHEMA_LEVEL);
      for (const migration of migrations) {
        expect(migration.id).toMatch(/^\d{4}_[a-z0-9_]+$/);
        expect(migration.checksum).toMatch(/^[0-9a-f]{64}$/);
        expect(migration.checksum).toBe(checksumSql(migration.sql));
        expect(migration.appMin).toBe(APP_COMPATIBILITY.min);
        expect(migration.appMax).toBe(APP_COMPATIBILITY.max);
      }
    }
  });

  it("splits statement breakpoints and ignores empty fragments", () => {
    expect(
      splitSqlStatements(
        "CREATE TABLE a (id text);--> statement-breakpoint\n  --> statement-breakpoint\nDROP TABLE a;",
      ),
    ).toEqual(["CREATE TABLE a (id text);", "DROP TABLE a;"]);
  });

  it("plans pending migrations in order and verifies applied checksums", () => {
    const available = listMigrations("sqlite");
    const fresh = planMigrations("sqlite", available, []);
    expect(fresh.pending.map((migration) => migration.id)).toEqual(
      available.map((migration) => migration.id),
    );
    expect(fresh.alreadyApplied).toEqual([]);

    const appliedAll = available.map((migration) => ({
      migrationId: migration.id,
      checksum: migration.checksum,
    }));
    const rerun = planMigrations("sqlite", available, appliedAll);
    expect(rerun.pending).toEqual([]);
    expect(rerun.alreadyApplied).toEqual(available.map((migration) => migration.id));
    expect(rerun.checksumVerified).toBe(available.length);
  });

  it("rejects altered checksums, unknown applied migrations and out-of-order state", () => {
    const available = listMigrations("postgres");
    const first = available[0];
    expect(first).toBeDefined();
    if (!first) return;

    expect(() =>
      planMigrations("postgres", available, [{ migrationId: first.id, checksum: "0".repeat(64) }]),
    ).toThrow(/Checksum mismatch/);

    expect(() =>
      planMigrations("postgres", available, [
        { migrationId: "0009_unknown", checksum: "0".repeat(64) },
      ]),
    ).toThrow(/not present/);

    const second = {
      id: "0001_second",
      ordinal: 1,
      checksum: "1".repeat(64),
      sql: "",
      appMin: "0.1.0",
      appMax: "0.1.x",
    };
    const third = {
      id: "0002_third",
      ordinal: 2,
      checksum: "2".repeat(64),
      sql: "",
      appMin: "0.1.0",
      appMax: "0.1.x",
    };
    expect(() =>
      planMigrations(
        "postgres",
        [first, second, third],
        [
          { migrationId: first.id, checksum: first.checksum },
          { migrationId: third.id, checksum: third.checksum },
        ],
      ),
    ).toThrow(/after later migration/);
  });
});
