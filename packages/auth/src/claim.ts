import { createHash, timingSafeEqual } from "node:crypto";
import { type Clock, newId, systemClock } from "@sbp/core";
import type { DatabaseHandle } from "@sbp/database";
import { OWNER_BOOTSTRAP_SCOPE_KEY } from "@sbp/permissions";
import type { Auth } from "./auth";

export type ClaimErrorCode =
  "INVALID_CLAIM_PROOF" | "CLAIM_CONFLICT" | "INVALID_REQUEST" | "CLAIM_FAILED";

export class ClaimError extends Error {
  readonly code: ClaimErrorCode;
  readonly status: number;
  readonly retryable: boolean;

  constructor(code: ClaimErrorCode, status: number, message: string, retryable: boolean) {
    super(message);
    this.name = "ClaimError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

export interface ClaimOwnerInput {
  readonly email: string;
  readonly credential: string;
  readonly claimProof: string;
  readonly traceId?: string;
}

export interface ClaimOwnerDeps {
  readonly database: DatabaseHandle;
  readonly auth: Auth;
  readonly claimToken: string;
  readonly clock?: Clock;
}

export interface ClaimOwnerResult {
  readonly userId: string;
  readonly traceId: string;
}

export function verifyClaimProof(supplied: string, expected: string): boolean {
  const suppliedDigest = createHash("sha256").update(supplied, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(suppliedDigest, expectedDigest);
}

async function finalizeClaim(
  database: DatabaseHandle,
  input: { email: string; userId: string; at: number; traceId: string },
): Promise<void> {
  await database.transaction(async (tx) => {
    const finalized = await tx.installClaims.finalize({
      email: input.email,
      userId: input.userId,
      at: input.at,
    });
    if (!finalized) {
      throw new Error("Install claim reservation could not be finalized");
    }
    const bootstrap = await tx.policy.bootstrapOwner({
      userId: input.userId,
      at: input.at,
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    });
    await tx.loginRecords.append({
      userId: input.userId,
      method: "claim",
      outcome: "success",
      at: input.at,
    });
    await tx.audit.append({
      actorKey: "installer",
      action: "identity.claimed",
      targetKey: `user:${input.userId}`,
      outcome: "success",
      change: {
        method: "claim",
        roleId: bootstrap.roleId,
        grantId: bootstrap.grantId,
        policyRevision: bootstrap.policyRevision,
      },
      trace: input.traceId,
      at: input.at,
    });
    await tx.outbox.append({
      aggregateType: "identity",
      aggregateId: input.userId,
      streamSequence: 1,
      eventType: "identity.claimed",
      eventVersion: 1,
      occurredAt: input.at,
      trace: input.traceId,
      payload: { userId: input.userId },
      availableAt: input.at,
    });
  });
}

export async function claimInstallationOwner(
  deps: ClaimOwnerDeps,
  input: ClaimOwnerInput,
): Promise<ClaimOwnerResult> {
  if (!verifyClaimProof(input.claimProof, deps.claimToken)) {
    throw new ClaimError("INVALID_CLAIM_PROOF", 403, "The setup proof is not valid.", false);
  }

  const clock = deps.clock ?? systemClock;
  const traceId = input.traceId ?? newId();
  const email = input.email.trim().toLowerCase();
  const now = clock.nowMs();

  const reservation = await deps.database.transaction(async (tx) =>
    tx.installClaims.reservePending({ email, now }),
  );
  if (reservation === "claimed") {
    throw new ClaimError("CLAIM_CONFLICT", 409, "This installation already has an owner.", false);
  }

  if (reservation === "in_progress") {
    const claim = await deps.database.transaction(async (tx) => tx.installClaims.get());
    if (claim?.pendingEmail !== email || claim.claimedBy !== null) {
      throw new ClaimError(
        "CLAIM_CONFLICT",
        409,
        "A setup claim is already in progress. Try again later.",
        true,
      );
    }
    // Recovery path for a pending reservation whose auth user was already created.
    let userId: string;
    try {
      const signedIn = await deps.auth.api.signInEmail({
        body: { email, password: input.credential },
      });
      userId = signedIn.user.id;
    } catch {
      throw new ClaimError(
        "CLAIM_CONFLICT",
        409,
        "A setup claim is already in progress. Try again later.",
        true,
      );
    }
    await finalizeClaim(deps.database, { email, userId, at: clock.nowMs(), traceId });
    return { userId, traceId };
  }

  let userId: string;
  try {
    const created = await deps.auth.api.signUpEmail({
      body: {
        email,
        password: input.credential,
        name: email.split("@")[0] || "Owner",
      },
    });
    userId = created.user.id;
  } catch {
    await deps.database
      .transaction(async (tx) => tx.installClaims.releasePending({ email }))
      .catch(() => undefined);
    throw new ClaimError(
      "INVALID_REQUEST",
      400,
      "The owner account could not be created. Check the email and password.",
      false,
    );
  }

  try {
    await finalizeClaim(deps.database, { email, userId, at: now, traceId });
  } catch {
    // Fail closed: the pending reservation remains blocked and no policy grant exists.
    throw new ClaimError(
      "CLAIM_FAILED",
      500,
      "Setup could not finish. The installation remains unclaimed and requires operator recovery.",
      true,
    );
  }
  return { userId, traceId };
}
