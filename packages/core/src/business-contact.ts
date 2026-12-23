export interface ContactChannels {
  readonly email?: string;
  readonly phone?: string;
  readonly website?: string;
}

/**
 * Resolve effective public contact channels using precedence:
 * later sources override earlier ones channel-by-channel; unset channels fall back.
 */
export function resolveContact(
  base: ContactChannels | null | undefined,
  ...overrides: ReadonlyArray<ContactChannels | null | undefined>
): ContactChannels {
  const resolved: { email?: string; phone?: string; website?: string } = {};
  for (const source of [base, ...overrides]) {
    if (!source) continue;
    if (typeof source.email === "string" && source.email.length > 0) resolved.email = source.email;
    if (typeof source.phone === "string" && source.phone.length > 0) resolved.phone = source.phone;
    if (typeof source.website === "string" && source.website.length > 0) {
      resolved.website = source.website;
    }
  }
  return resolved;
}
