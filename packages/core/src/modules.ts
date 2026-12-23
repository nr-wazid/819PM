function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0);
}

export function moduleProvidedActions(provides: Record<string, unknown>): string[] {
  return stringList(provides.actions);
}

export function moduleProvidedSearchRegistrations(provides: Record<string, unknown>): string[] {
  return stringList(provides.searchRegistrations);
}

export function moduleActionMatches(
  moduleKey: string,
  actionKey: string,
  reference: string,
): boolean {
  return reference === actionKey || reference === `${moduleKey}:${actionKey}`;
}

export interface SiteActionReference {
  readonly nodeId: string | null;
  readonly action: string;
}

export function collectSiteActionReferences(tree: unknown): SiteActionReference[] {
  const refs: SiteActionReference[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
      return;
    }
    if (value === null || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    const props = record.props;
    if (props !== null && typeof props === "object" && !Array.isArray(props)) {
      const action = (props as Record<string, unknown>).action;
      if (typeof action === "string" && action.trim().length > 0) {
        refs.push({
          nodeId: typeof record.id === "string" ? record.id : null,
          action: action.trim(),
        });
      }
    }
    for (const entry of Object.values(record)) {
      if (entry !== null && typeof entry === "object") visit(entry);
    }
  };
  visit(tree);
  return refs;
}
