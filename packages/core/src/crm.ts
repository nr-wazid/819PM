export const CRM_CHANNEL_KINDS = ["email", "phone", "subject"] as const;
export type CrmChannelKind = (typeof CRM_CHANNEL_KINDS)[number];

export function normalizeCrmChannelValue(kind: CrmChannelKind, raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 300) return null;
  if (kind === "email") {
    const normalized = trimmed.toLowerCase();
    if (normalized.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) return null;
    return normalized;
  }
  if (kind === "phone") {
    const compact = trimmed.replace(/[\s().-]+/g, "");
    if (!/^\+?\d{5,20}$/.test(compact)) return null;
    return compact;
  }
  const compact = trimmed.replace(/\s+/g, "");
  if (compact.length === 0 || compact.length > 200) return null;
  return compact.includes("@") ? compact.toLowerCase() : compact;
}
