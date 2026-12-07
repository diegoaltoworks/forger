/** A count of criteria is only a proxy for a ticket's size, so it warns and never refuses. Pure. */
export function countWarnings(count: number, max: number | undefined): string[] {
  if (max === undefined || count <= max) return [];
  return [`${count} acceptance criteria, over the limit of ${max} (criteria.max_count): a ticket this long is usually more than one slice`];
}
