export function parseCommaSeparatedOptions(text: string): string[] {
  return text
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function formatCommaSeparatedOptions(options: readonly string[] | undefined): string {
  return (options ?? []).join(", ");
}
