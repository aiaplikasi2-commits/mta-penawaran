/**
 * Capitalizes the first alphabetical character of descriptive table text
 * while preserving the user's casing for all subsequent characters (e.g. "cuci AC split wall" -> "Cuci AC split wall").
 */
export function formatSentenceCase(value: unknown): string {
  if (typeof value !== 'string') return '';
  if (!value) return '';
  return value.replace(/^(\s*)([a-z\u00C0-\u024F])/, (_, ws: string, ch: string) => ws + ch.toUpperCase());
}
