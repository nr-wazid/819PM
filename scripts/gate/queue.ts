#!/usr/bin/env bun
import { completedSet, computeStatus, type IncrementEntry, isReady, lowerId, normId } from "./lib";

export interface ReadyEntry extends IncrementEntry {
  readonly verifierScript: string;
  readonly evidence: string;
  readonly specPath: string;
}

export interface QueueSummary {
  readonly total: number;
  readonly completed: number;
  readonly gen2Completed: number;
  readonly legacyCompleted: number;
  readonly remaining: number;
  readonly ready: ReadyEntry[];
  readonly phases: Array<{
    readonly phase: number;
    readonly total: number;
    readonly completed: number;
    readonly ready: number;
    readonly complete: boolean;
  }>;
  readonly earliestIncompletePhase: number | null;
}

function specPathFor(entry: IncrementEntry): string {
  return entry.source;
}

export function buildQueue(): QueueSummary {
  const { entries, statuses } = computeStatus();
  const completed = completedSet(statuses);
  const readyEntries = entries
    .filter((entry) => isReady(entry, completed))
    .map((entry) => ({
      ...entry,
      verifierScript: `scripts/${lowerId(entry.id)}-verify.ts`,
      evidence: `specs/testing/evidence/${normId(entry.id)}`,
      specPath: specPathFor(entry),
    }));

  const phaseNumbers = [...new Set(entries.map((entry) => entry.phase))].sort((a, b) => a - b);
  const phases = phaseNumbers.map((phase) => {
    const phaseEntries = entries.filter((entry) => entry.phase === phase);
    const done = phaseEntries.filter(
      (entry) => statuses.get(entry.id)?.status !== "incomplete",
    ).length;
    const ready = phaseEntries.filter((entry) => isReady(entry, completed)).length;
    return {
      phase,
      total: phaseEntries.length,
      completed: done,
      ready,
      complete: done === phaseEntries.length,
    };
  });

  let gen2Completed = 0;
  let legacyCompleted = 0;
  let incomplete = 0;
  for (const status of statuses.values()) {
    if (status.status === "gen2") gen2Completed += 1;
    else if (status.status === "legacy") legacyCompleted += 1;
    else incomplete += 1;
  }

  return {
    total: entries.length,
    completed: gen2Completed + legacyCompleted,
    gen2Completed,
    legacyCompleted,
    remaining: incomplete,
    ready: readyEntries,
    phases,
    earliestIncompletePhase: phases.find((phase) => !phase.complete)?.phase ?? null,
  };
}

function printHuman(summary: QueueSummary): void {
  process.stdout.write(
    `Progress: ${summary.completed}/${summary.total} increments have evidence (${summary.gen2Completed} gen2-gated, ${summary.legacyCompleted} legacy self-review); ${summary.remaining} remaining.\n`,
  );
  process.stdout.write(
    `Phases: ${summary.phases.map((phase) => `P${phase.phase} ${phase.completed}/${phase.total}${phase.complete ? " (complete)" : ""}`).join(" · ")}\n`,
  );
  process.stdout.write(`Ready increments (queue order): ${summary.ready.length}\n`);
  for (const entry of summary.ready.slice(0, 20)) {
    process.stdout.write(
      `  ${entry.id} [phase ${entry.phase}] ${entry.moduleName}: ${entry.outcome.slice(0, 120)}\n    spec=${entry.specPath} verifier=${entry.verifierScript} evidence=${entry.evidence}\n`,
    );
  }
  if (summary.ready.length > 20) {
    process.stdout.write(`  … and ${summary.ready.length - 20} more ready increments\n`);
  }
}

function main(): void {
  const args = process.argv.slice(2);
  const summary = buildQueue();
  if (args.includes("--json")) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return;
  }
  if (args.includes("--next")) {
    const next = summary.ready[0];
    if (!next) {
      process.stdout.write("NO_READY_INCREMENT\n");
      process.exitCode = 1;
      return;
    }
    process.stdout.write(
      `${JSON.stringify({
        id: next.id,
        outcome: next.outcome,
        module: next.moduleName,
        phase: next.phase,
        spec: next.specPath,
        verifier: next.verifierScript,
        evidence: next.evidence,
        requires: next.requires,
      })}\n`,
    );
    return;
  }
  printHuman(summary);
}

if (import.meta.main) main();
