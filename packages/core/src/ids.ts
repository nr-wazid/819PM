import { randomUUID } from "node:crypto";

/** Opaque, immutable identifiers are generated in one place. */
export function newId(): string {
  return randomUUID();
}
