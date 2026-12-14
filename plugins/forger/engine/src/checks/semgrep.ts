import {readFileSync} from 'fs';

export interface SemgrepAccepted {
  rule: string;
  file: string;
  reason: string;
}

interface SarifResult {
  ruleId?: string;
  locations?: Array<{physicalLocation?: {artifactLocation?: {uri?: string}; region?: {startLine?: number}}}>;
}

export interface SemgrepFinding {
  rule: string;
  file: string;
  line: number;
}

export function sarifFindings(sarif: {runs?: Array<{results?: SarifResult[]}>}): SemgrepFinding[] {
  return (sarif.runs ?? []).flatMap(run =>
    (run.results ?? []).map(r => {
      const loc = r.locations?.[0]?.physicalLocation;
      return {rule: r.ruleId ?? '', file: loc?.artifactLocation?.uri ?? '', line: loc?.region?.startLine ?? 0};
    }),
  );
}

/** Findings with no baseline entry for the same rule and file, and entries that match no finding. */
export function compareToBaseline(findings: SemgrepFinding[], accepted: SemgrepAccepted[]): {fresh: SemgrepFinding[]; stale: SemgrepAccepted[]} {
  const key = (rule: string, file: string): string => `${rule}\u0000${file}`;
  const known = new Set(accepted.map(a => key(a.rule, a.file)));
  const seen = new Set(findings.map(f => key(f.rule, f.file)));
  return {
    fresh: findings.filter(f => !known.has(key(f.rule, f.file))),
    stale: accepted.filter(a => !seen.has(key(a.rule, a.file))),
  };
}

export function gate(sarifPath: string, baselinePath: string): {code: number; lines: string[]} {
  const sarif = JSON.parse(readFileSync(sarifPath, 'utf-8'));
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf-8')) as {accepted: SemgrepAccepted[]};
  const {fresh, stale} = compareToBaseline(sarifFindings(sarif), baseline.accepted);
  const lines = [
    ...stale.map(s => `stale baseline entry: ${s.rule} in ${s.file}`),
    ...fresh.map(f => `${f.file}:${f.line} ${f.rule}`),
  ];
  if (fresh.length) lines.push(`${fresh.length} finding(s) not in ${baselinePath}`);
  return {code: fresh.length ? 1 : 0, lines};
}

export function main(argv: string[], print: (line: string) => void): number {
  const {code, lines} = gate(argv[0] ?? '', argv[1] ?? '');
  for (const l of lines) print(l);
  return code;
}

if (import.meta.main) process.exit(main(process.argv.slice(2), console.log));
