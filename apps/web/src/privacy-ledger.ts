import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { PrivacyLedgerEntry } from "@sbp/database";
import type { AppConfig } from "./config";

export function isPrivacyLedgerEntry(value: unknown): value is PrivacyLedgerEntry {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const raw = value as Record<string, unknown>;
  if (raw.kind === "erasure") {
    return (
      typeof raw.at === "number" &&
      typeof raw.requestId === "string" &&
      typeof raw.subject === "string" &&
      typeof raw.trace === "string" &&
      Array.isArray(raw.actions) &&
      raw.actions.every((entry) => {
        if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return false;
        const action = entry as Record<string, unknown>;
        return (
          typeof action.dataClass === "string" &&
          (action.action === "erased" ||
            action.action === "anonymized" ||
            action.action === "retained")
        );
      })
    );
  }
  if (raw.kind === "consent_withdrawn") {
    return (
      typeof raw.at === "number" &&
      typeof raw.subject === "string" &&
      typeof raw.purpose === "string" &&
      typeof raw.channel === "string" &&
      typeof raw.policyVersion === "number" &&
      typeof raw.decisionId === "string" &&
      typeof raw.trace === "string"
    );
  }
  return false;
}

export function appendPrivacyLedger(
  config: AppConfig,
  entries: readonly PrivacyLedgerEntry[],
): void {
  if (entries.length === 0) return;
  mkdirSync(dirname(config.erasureLedgerPath), { recursive: true });
  const lines = entries.map((entry) => JSON.stringify(entry)).join("\n");
  try {
    appendFileSync(config.erasureLedgerPath, `${lines}\n`, "utf8");
  } catch (error) {
    throw new Error(
      `Privacy ledger could not be updated: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
}

export function readPrivacyLedger(config: AppConfig): PrivacyLedgerEntry[] {
  if (!existsSync(config.erasureLedgerPath)) return [];
  const raw = readFileSync(config.erasureLedgerPath, "utf8");
  const entries: PrivacyLedgerEntry[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error("Erasure ledger contains invalid JSON.");
    }
    if (!isPrivacyLedgerEntry(parsed)) {
      throw new Error("Erasure ledger contains an invalid entry.");
    }
    entries.push(parsed);
  }
  return entries;
}
