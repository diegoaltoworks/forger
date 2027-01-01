/** How much a desk item matters, decided from facts by one table. Pure. */

export type Severity = 'high' | 'medium' | 'low';

export interface SeverityFacts {
  kind: string;
  /** The labels of the issue the item is about. */
  labels: readonly string[];
  /** Other tickets wait for that issue. */
  awaited: boolean;
}

/** The first row that holds decides; an item no row holds for is low. */
const TABLE: ReadonlyArray<readonly [Severity, (f: SeverityFacts) => boolean]> = [
  ['high', f => f.kind === 'halt' || f.labels.includes('P0') || f.awaited],
  ['medium', f => f.kind === 'review' || f.kind === 'baseline' || f.labels.includes('bug')],
];

export function severityOf(facts: SeverityFacts): Severity {
  return TABLE.find(([, holds]) => holds(facts))?.[0] ?? 'low';
}
