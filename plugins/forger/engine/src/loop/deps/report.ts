/** The dependency plan of a repository, and its text. */

import type {CapturingRunner} from '../../ports';
import {readDependencies} from './manifests';
import {readAdvisories} from './advisories';
import {planDependencies, type DependencyPlan, type Move, type Unmeasured} from './plan';
import {readPublished} from './registry';

const OUTSIDE: Unmeasured[] = ['other ecosystems', 'runtime pins', 'action pins', 'container base images'].map(what => ({
  what,
  why: 'only packages from the npm registry are read',
}));

export type DependencyReport = DependencyPlan & {measured: boolean; cooldown_days: number};

export function dependencyReport(root: string, capture: CapturingRunner, cooldownDays: number, now: Date, advisoryCommand?: string): DependencyReport {
  const read = readDependencies(root);
  if (read === null) {
    const why = {what: 'dependencies', why: 'no package.json at the root'};
    return {measured: false, cooldown_days: cooldownDays, bumps: [], majors: [], held: [], not_measured: [why, ...OUTSIDE]};
  }
  const registry = new Map([...new Set(read.uses.map(u => u.name))].map(name => [name, readPublished(capture, name)]));
  const advisories = advisoryCommand === undefined ? null : readAdvisories(capture, advisoryCommand);
  const plan = planDependencies(read.uses, registry, cooldownDays, now, advisories ?? []);
  const unread =
    advisories === null
      ? [{what: 'advisories', why: 'no deps.advisory_command is configured'}]
      : advisories.filter(a => !registry.has(a.package)).map(a => ({what: `advisory ${a.id}`, why: `${a.package} is not a direct dependency`}));
  return {measured: true, cooldown_days: cooldownDays, ...plan, not_measured: [...read.not_measured, ...plan.not_measured, ...unread, ...OUTSIDE]};
}

function moves(title: string, list: Move[]): string[] {
  const line = (m: Move): string => `  ${m.name} -> ${m.target} (${m.in.map(u => `${u.version} in ${u.dir}`).join(', ')})${m.advisories ? ` fixes ${m.advisories.join(', ')}` : ''}`;
  return list.length === 0 ? [`${title}: none`] : [`${title}:`, ...list.map(line)];
}

export function formatDependencies(report: DependencyReport): string {
  const unmeasured = report.not_measured.map(n => `  ${n.what}: ${n.why}`);
  if (!report.measured) return ['Dependencies are not measured for this repository.', 'Not measured:', ...unmeasured].join('\n');
  return [
    `Cooldown: ${report.cooldown_days} days since publishing`,
    ...moves('Bumps', report.bumps),
    ...moves('Majors', report.majors),
    ...(report.held.length === 0 ? ['Held: none'] : ['Held:', ...report.held.map(h => `  ${h.name} ${h.version} until ${h.until}`)]),
    'Not measured:',
    ...unmeasured,
  ].join('\n');
}
