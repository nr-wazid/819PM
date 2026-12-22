#!/usr/bin/env bun
import { openSqliteDatabase } from "@sbp/database/sqlite";

const [databasePath, tag] = process.argv.slice(2);
if (!databasePath || !tag) {
  process.stderr.write("usage: k02-sqlite-race-worker.ts <dbPath> <tag>\n");
  process.exit(2);
}

const handle = openSqliteDatabase(databasePath);
try {
  await handle.transaction(async (tx) => {
    await tx.audit.append({
      actorKey: "user:owner",
      action: "outbox.race",
      targetKey: "race",
      outcome: "success",
      change: { tag },
      trace: `trace-race-${tag}`,
      at: 1_800_000_002_010,
    });
    await tx.outbox.append({
      aggregateType: "site",
      aggregateId: "race",
      streamSequence: 1,
      eventType: "site.published",
      eventVersion: 1,
      occurredAt: 1_800_000_002_010,
      trace: `trace-race-${tag}`,
      payload: { tag },
      availableAt: 1_800_000_002_010,
    });
  });
  process.stdout.write(`win ${tag}\n`);
} catch (error) {
  process.stderr.write(`lose ${tag}: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
} finally {
  await handle.close();
}
