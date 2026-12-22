export interface Clock {
  nowMs(): number;
}

export const systemClock: Clock = Object.freeze({
  nowMs: () => Date.now(),
});

export function fixedClock(ms: number): Clock {
  if (!Number.isSafeInteger(ms) || ms < 0) {
    throw new RangeError("Fixed clock time must be a non-negative safe integer");
  }
  return Object.freeze({ nowMs: () => ms });
}
