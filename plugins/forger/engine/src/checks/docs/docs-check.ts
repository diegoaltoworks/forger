/**
 * `check docs`: runs the writing rules over every text file git tracks or
 * would track (see `projectFiles`), so ignored files (the denylist itself,
 * build output) are never scanned. The docs pack's content rules (links, images,
 * diagrams, glossary terms) run on Markdown files only when that pack is installed.
 */

import {existsSync, readdirSync, readFileSync} from 'fs';
import {join} from 'path';

import {checkExamples, shellExecutor} from './examples';
import {checkAvoidedTerms, checkDiagrams, checkLinks, parseGlossaryAvoid, type AvoidedTerm, type LinkWorld} from './docs-content';
import {branchPr, branchTicket, CATALOGUE_OPINION, CATALOGUE_PATH, checkCatalogue, ticketsOf, type TicketFacts} from '../../catalogue';
import {CONFIG_KEYS, loadConfig} from '../../config';
import type {CommandRunner} from '../../ports';
import {projectFiles} from '../files';
import {checkRoadmap, issuesOf, ROADMAP_OPINION, ROADMAP_PATH} from './docs-roadmap';
import {checkCommandMentions, checkConfigKeys, CONFIG_PAGE, type CommandHelp} from './reference';
import {checkCommandRows, checkPackTables, checkSkillsNamed, COMMANDS_PAGE, PACKS_PAGE, SKILLS_PAGE, type PackFacts} from './tables';
import {checkCommandSlots, slotsByCommand, type DefinitionShape} from './docs-slots';
import {checkDurablePage, checkRepeated, isComparedPage} from './durable';
import {checkReadme, isCheckedReadme, type ReadmeFinding} from './docs-readme';
import {checkText, parseDenylist} from './docs-rules';
import {LOCK_PATH, parseLock} from '../../packs';
import type {Finding} from '../waivers';
import {forgerPath} from '../../config';

/** Lockfiles are generated, not written. */
const SKIP = [/(^|\/)bun\.lock$/];

/** The ids in the project's lock; no lock means no packs. */
export function installedPackIds(projectRoot: string): string[] {
  const path = forgerPath(projectRoot, LOCK_PATH);
  return existsSync(path) ? parseLock(readFileSync(path, 'utf-8')).packs.map(p => p.id) : [];
}

const GLOSSARY = 'GLOSSARY.md';
const COMMAND_FILE = /^plugins\/forger\/commands\/[^/]+\.md$/;
const DEFINITION = 'plugins/forger/pipeline/default.json';

/** The slots per command of the definition the plugin ships; null in a project that does not carry the plugin. */
function shippedSlots(projectRoot: string): Record<string, string[]> | null {
  const path = join(projectRoot, DEFINITION);
  if (!existsSync(path)) return null;
  return slotsByCommand(JSON.parse(readFileSync(path, 'utf-8')) as DefinitionShape);
}

function contentRules(projectRoot: string, run: CommandRunner, avoided: AvoidedTerm[]): (file: string, text: string) => Finding[] {
  const world: LinkWorld = {
    exists: p => existsSync(join(projectRoot, p)),
    read: p => (existsSync(join(projectRoot, p)) ? readFileSync(join(projectRoot, p), 'utf-8') : null),
  };
  const execute = shellExecutor(run, projectRoot);
  return (file, text) => [
    ...checkLinks(file, text, world),
    ...checkDiagrams(file, text),
    ...checkExamples(file, text, execute),
    ...(file === GLOSSARY ? [] : checkAvoidedTerms(file, text, avoided)),
  ];
}

/** README findings, failures and warnings, when the docs pack is installed. */
export function readmeFindings(projectRoot: string, run: CommandRunner, packs: string[] = installedPackIds(projectRoot)): ReadmeFinding[] {
  if (!packs.includes('docs')) return [];
  return projectFiles(run)
    .filter(f => isCheckedReadme(f) && existsSync(join(projectRoot, f)))
    .flatMap(f => checkReadme(f, readFileSync(join(projectRoot, f), 'utf-8')));
}

/** The warnings alone: reported by `check docs`, never failing it. */
export function runDocsWarnings(projectRoot: string, run: CommandRunner, packs?: string[]): ReadmeFinding[] {
  return readmeFindings(projectRoot, run, packs).filter(f => f.severity === 'warn');
}

/**
 * The catalogue's missing or stale statuses. Facts the tracker cannot give
 * leave only the structure checked. On a ticket branch, a Fixed row may name
 * that ticket while its issue is still open: the merge closes it. Once the
 * branch has an open PR, an Open row whose only open issue is that ticket fails.
 */
export function catalogueFindings(
  projectRoot: string,
  run: CommandRunner,
  lookup: (tickets: number[]) => TicketFacts | null = () => null
): Finding[] {
  const path = join(projectRoot, CATALOGUE_PATH);
  if (!existsSync(path)) return [];
  const text = readFileSync(path, 'utf-8');
  const ticket = branchTicket(run);
  return checkCatalogue(text, lookup(ticketsOf(text)), ticket, ticket === null ? null : branchPr(run)).map(p => ({file: CATALOGUE_PATH, line: p.line, rule: p.rule, opinion: CATALOGUE_OPINION, detail: p.detail}));
}

/** Roadmap items that link no issue, or only closed ones (when the tracker can say). */
export function roadmapFindings(projectRoot: string, lookup: (tickets: number[]) => TicketFacts | null = () => null): Finding[] {
  const path = join(projectRoot, ROADMAP_PATH);
  if (!existsSync(path)) return [];
  const text = readFileSync(path, 'utf-8');
  const facts = lookup([...new Set(issuesOf(text))]);
  const closed = new Set<number>([...(facts ?? [])].filter(([, f]) => f.closed).map(([n]) => n));
  return checkRoadmap(text, closed).map(p => ({file: ROADMAP_PATH, line: p.line, rule: p.rule, opinion: ROADMAP_OPINION, detail: p.detail}));
}

/** Pages that are history or generated, not a statement of what the engine does now. */
const NOT_CURRENT = [/^docs\/adr\//, /^docs\/plan-/, /(^|\/)fixtures\//, /(^|\/)CHANGELOG\.md$/];

/** The command and config key statements of the pages, compared with the help text and the config type. */
export function referenceFindings(projectRoot: string, files: string[], help: CommandHelp | undefined): Finding[] {
  const out: Finding[] = [];
  for (const file of files) {
    const path = join(projectRoot, file);
    if (!file.endsWith('.md') || NOT_CURRENT.some(r => r.test(file)) || !existsSync(path)) continue;
    const text = readFileSync(path, 'utf-8');
    if (help) out.push(...checkCommandMentions(file, text, help));
    if (file === CONFIG_PAGE) out.push(...checkConfigKeys(file, text, CONFIG_KEYS));
  }
  return out;
}

const PLUGIN = 'plugins/forger';

const namesIn = (dir: string, keep: (name: string, full: string) => string | null): string[] =>
  existsSync(dir) ? readdirSync(dir).sort().flatMap(n => keep(n, join(dir, n)) ?? []) : [];

/** The tables of the packs, commands and skill slots pages against the pack manifests, command files and skill folders the plugin ships; nothing in a project that does not carry the plugin. */
export function tableFindings(projectRoot: string): Finding[] {
  const out: Finding[] = [];
  const read = (page: string): string | null => (existsSync(join(projectRoot, page)) ? readFileSync(join(projectRoot, page), 'utf-8') : null);
  const packsText = read(PACKS_PAGE);
  const packs: PackFacts[] = namesIn(join(projectRoot, PLUGIN, 'packs'), (_, full) => (existsSync(join(full, 'pack.json')) ? full : null)).map(full => {
    const manifest = JSON.parse(readFileSync(join(full, 'pack.json'), 'utf-8')) as {id: string; opinions?: Array<{id: string; rung: string}>};
    return {id: manifest.id, checks: (manifest.opinions ?? []).filter(o => o.rung === 'check').map(o => o.id)};
  });
  if (packsText !== null) out.push(...checkPackTables(PACKS_PAGE, packsText, packs));
  const commandsText = read(COMMANDS_PAGE);
  const commands = namesIn(join(projectRoot, PLUGIN, 'commands'), n => (n.endsWith('.md') ? n.slice(0, -3) : null));
  if (commandsText !== null) out.push(...checkCommandRows(COMMANDS_PAGE, commandsText, commands));
  const skillsText = read(SKILLS_PAGE);
  const skills = namesIn(join(projectRoot, PLUGIN, 'skills'), (n, full) => (existsSync(join(full, 'SKILL.md')) ? n : null));
  if (skillsText !== null) out.push(...checkSkillsNamed(SKILLS_PAGE, skillsText, skills));
  return out;
}

/** The transient-text rules of the numbered and reference pages, and paragraphs that two pages share. */
export function durableFindings(projectRoot: string, files: string[]): Finding[] {
  const pages = files
    .filter(f => f.endsWith('.md') && existsSync(join(projectRoot, f)))
    .filter(f => isComparedPage(f) || /^docs\/(?:\d{2}-[^/]+|reference\/[^/]+)\.md$/.test(f))
    .map(file => ({file, text: readFileSync(join(projectRoot, file), 'utf-8')}));
  return [...pages.flatMap(p => checkDurablePage(p.file, p.text)), ...checkRepeated(pages)];
}

export function runDocsCheck(
  projectRoot: string,
  run: CommandRunner,
  packs: string[] = installedPackIds(projectRoot),
  lookup?: (tickets: number[]) => TicketFacts | null,
  help?: CommandHelp | undefined
): Finding[] {
  const denyFile = join(projectRoot, '.forger-denylist');
  const terms = existsSync(denyFile) ? parseDenylist(readFileSync(denyFile, 'utf-8')) : [];
  const names = loadConfig(projectRoot).model_names;
  const files = projectFiles(run).filter(f => !SKIP.some(s => s.test(f)));

  const glossary = join(projectRoot, GLOSSARY);
  const content =
    packs.includes('docs')
      ? contentRules(projectRoot, run, existsSync(glossary) ? parseGlossaryAvoid(readFileSync(glossary, 'utf-8')) : [])
      : null;

  const slots = shippedSlots(projectRoot);
  const out: Finding[] = [];
  for (const file of files) {
    const path = join(projectRoot, file);
    if (!existsSync(path)) continue;
    const buf = readFileSync(path);
    if (buf.includes(0)) continue;
    const text = buf.toString('utf-8');
    out.push(...checkText(file, text, terms, names));
    if (content && file.endsWith('.md')) out.push(...content(file, text));
    if (slots && COMMAND_FILE.test(file)) out.push(...checkCommandSlots(file, text, slots));
  }
  out.push(...readmeFindings(projectRoot, run, packs).filter(f => f.severity === 'fail'));
  if (packs.includes('docs')) out.push(...catalogueFindings(projectRoot, run, lookup), ...roadmapFindings(projectRoot, lookup), ...referenceFindings(projectRoot, files, help), ...tableFindings(projectRoot), ...durableFindings(projectRoot, files));
  return out;
}
