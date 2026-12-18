/**
 * Formats descriptive table text into sentence case:
 * only the first alphabetical character is uppercase, and all subsequent characters are lowercase.
 * Preserves leading/trailing whitespace if needed or trims?
 * Notice: for display/blur, trimming leading spaces or keeping leading whitespace before capitalizing
 * ensures single clean sentence case. We trim leading whitespace? Better: match(/^(\s*)([a-z\u00C0-\u024F])/)
 * so whitespace is preserved on blur if any, while first letter becomes uppercase and rest lowercase.
 */
export function formatSentenceCase(value: unknown): string {
  if (typeof value !== 'string') return '';
  if (!value) return '';
  const lower = value.toLowerCase();
  return lower.replace(/^(\s*)([a-z\u00C0-\u024F])/, (_, ws: string, ch: string) => ws + ch.toUpperCase());
}
