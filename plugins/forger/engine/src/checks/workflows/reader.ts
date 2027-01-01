/**
 * The one reader of `.github/workflows/`: a file's text becomes its events,
 * jobs, steps and caches, with the line of each. Every check of the pack that
 * needs a workflow reads it through here. Pure.
 */

interface Step {
  uses: string;
  run: string;
  /** The `with` inputs that are single values, as text. */
  with: Record<string, string>;
  if: string;
  /** The step's working directory, else the job's or the workflow's default; empty at the root. */
  dir: string;
  /** The line of the step's `uses`, or of the first line of its `run`. */
  line: number;
}

interface Cache {
  key: string;
  restoreKeys: string;
  line: number;
}

interface Job {
  id: string;
  /** The image the job runs in; empty when it runs on the runner. */
  container: string;
  if: string;
  needs: string[];
  line: number;
  env: Record<string, string>;
  steps: Step[];
  caches: Cache[];
}

/** What narrows an event under `on`; a list that is absent narrows nothing. */
interface EventFilter {
  branches?: string[] | undefined;
  branchesIgnore?: string[] | undefined;
  tags?: string[] | undefined;
  types?: string[] | undefined;
}

export interface Workflow {
  file: string;
  events: string[];
  filters: Record<string, EventFilter>;
  jobs: Job[];
}

type Map_ = Record<string, unknown>;

const asMap = (v: unknown): Map_ => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Map_) : {});

const scalars = (v: unknown): Record<string, string> =>
  Object.fromEntries(
    Object.entries(asMap(v))
      .filter(([, x]) => typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean')
      .map(([k, x]) => [k, String(x)])
  );

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The 1-based line of the first line at or after `from` that holds `needle`; `from` when none does. */
export function lineOf(source: string, needle: string, from = 1): number {
  const lines = source.split('\n');
  const wanted = needle.split('\n')[0]?.trim() ?? '';
  const at = wanted === '' ? -1 : lines.findIndex((l, i) => i >= from - 1 && l.includes(wanted));
  return at < 0 ? from : at + 1;
}

/** YAML reads an unquoted `3.10` as the number 3.1, so a version is quoted before it is parsed. */
const quoteVersions = (source: string): string => source.replace(/([\w-]*(?:-version|_VERSION)[ \t]*:[ \t]*)(\d+(?:\.\d+)*)(?=[ \t]*(?:[#,}\r\n]|$))/g, '$1"$2"');

function eventsOf(on: unknown): string[] {
  if (typeof on === 'string') return [on];
  if (Array.isArray(on)) return on.filter((e): e is string => typeof e === 'string');
  return Object.keys(asMap(on));
}

const list = (v: unknown): string[] | undefined => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);

function filtersOf(on: unknown): Record<string, EventFilter> {
  return Object.fromEntries(
    Object.entries(asMap(on)).map(([event, raw]) => {
      const f = asMap(raw);
      return [event, {branches: list(f.branches), branchesIgnore: list(f['branches-ignore']), tags: list(f.tags), types: list(f.types)}];
    })
  );
}

const defaultDir = (v: unknown): string => text(asMap(asMap(asMap(v).defaults).run)['working-directory']);

/** Null when the text is not a workflow the parser can read. */
export function readWorkflow(file: string, source: string): Workflow | null {
  let doc: unknown;
  try {
    doc = Bun.YAML.parse(quoteVersions(source));
  } catch {
    return null;
  }
  const root = asMap(doc);
  if (Object.keys(asMap(root.jobs)).length === 0) return null;
  let from = 1;
  const jobs = Object.entries(asMap(root.jobs)).map(([id, raw]): Job => {
    const job = asMap(raw);
    from = lineOf(source, `${id}:`, from);
    const line = from;
    const caches: Cache[] = [];
    const steps = (Array.isArray(job.steps) ? job.steps : []).map((s): Step => {
      const step = asMap(s);
      const uses = text(step.uses);
      const run = text(step.run);
      from = lineOf(source, uses || run, from);
      const inputs = scalars(step.with);
      if (/^actions\/cache(\/restore)?@/.test(uses)) {
        const key = inputs.key ?? '';
        caches.push({key, restoreKeys: inputs['restore-keys'] ?? '', line: lineOf(source, key, from)});
      }
      return {uses, run, with: inputs, if: String(step.if ?? ''), dir: text(step['working-directory']) || defaultDir(job) || defaultDir(root), line: from};
    });
    const container = typeof job.container === 'string' ? job.container : text(asMap(job.container).image);
    return {id, container, if: String(job.if ?? ''), needs: list(job.needs) ?? [], line, env: {...scalars(root.env), ...scalars(job.env)}, steps, caches};
  });
  return {file, events: eventsOf(root.on), filters: filtersOf(root.on), jobs};
}
