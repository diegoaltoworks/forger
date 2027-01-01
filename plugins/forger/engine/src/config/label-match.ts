/** Whether a label matches a pattern of `tracker.ignore`; a trailing `*` matches a prefix. Pure. */
export function labelMatches(label: string, pattern: string): boolean {
  return pattern.endsWith('*') ? label.startsWith(pattern.slice(0, -1)) : label === pattern;
}
