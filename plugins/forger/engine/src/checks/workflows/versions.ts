/**
 * Where a project names a runtime version: version files, workflow steps,
 * install scripts and images. Each place becomes one site. An expression that
 * cannot be resolved from the file, such as a matrix value, is no site: a
 * matrix names several versions on purpose. Pure.
 */

import {lineOf, type Workflow} from './reader';

export type Runtime = 'node' | 'bun' | 'python' | 'go' | 'ruby';

export interface Site {
  runtime: Runtime;
  /** The version as named, without a `v`; a floating tag keeps its word. */
  version: string;
  floating: boolean;
  file: string;
  line: number;
  source: 'version-file' | 'workflow' | 'script' | 'image';
}

const VERSION_FILES: Record<string, Runtime> = {'.nvmrc': 'node', '.node-version': 'node', '.bun-version': 'bun', '.python-version': 'python', '.ruby-version': 'ruby', '.go-version': 'go'};
const TOOL_NAMES: Record<string, Runtime> = {node: 'node', nodejs: 'node', bun: 'bun', python: 'python', go: 'go', golang: 'go', ruby: 'ruby'};
const IMAGES: Record<string, Runtime> = {node: 'node', 'oven/bun': 'bun', python: 'python', golang: 'go', ruby: 'ruby'};
const SETUP_ACTIONS: Array<[RegExp, Runtime]> = [
  [/^actions\/setup-node@/, 'node'],
  [/^oven-sh\/setup-bun@/, 'bun'],
  [/^actions\/setup-python@/, 'python'],
  [/^actions\/setup-go@/, 'go'],
  [/^ruby\/setup-ruby@/, 'ruby'],
];

const basename = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

export const isDockerfile = (path: string): boolean => /^(Dockerfile|Containerfile)(\..+)?$|\.(Dockerfile|dockerfile)$/.test(basename(path));
export const isInstallScript = (path: string): boolean => /^(install|setup|bootstrap|post-?create)[\w.-]*\.sh$/i.test(basename(path));
export const isVersionFile = (path: string): boolean => basename(path) === '.tool-versions' || basename(path) in VERSION_FILES;

const FLOATING = /^(latest|lts.*|current|stable|node|canary|nightly|edge)$|[*^~<>|]|(^|\.)x(\.|$)/i;

function site(runtime: Runtime, raw: string, file: string, line: number, source: Site['source']): Site[] {
  const version = raw.trim().replace(/^["']|["']$/g, '').replace(/^(bun-)?v(?=\d)/, '');
  if (version === '' || version.includes('$')) return [];
  return [{runtime, version, floating: FLOATING.test(version), file, line, source}];
}

function fromVersionFile(file: string, text: string): Site[] {
  const lines = text.split('\n').map((l, i) => ({value: l.replace(/#.*/, '').trim(), line: i + 1})).filter(l => l.value !== '');
  const runtime = VERSION_FILES[basename(file)];
  if (runtime) return lines.slice(0, 1).flatMap(l => site(runtime, l.value, file, l.line, 'version-file'));
  return lines.flatMap(l => {
    const [tool = '', version = ''] = l.value.split(/\s+/);
    const named = TOOL_NAMES[tool];
    return named ? site(named, version, file, l.line, 'version-file') : [];
  });
}

const COMMANDS: Array<{pattern: RegExp; runtime: (m: RegExpMatchArray) => Runtime; version: (m: RegExpMatchArray) => string}> = [
  {pattern: /bun\.sh\/install(?:[^\n]*?\bbun-v(\d[\w.]*))?/, runtime: () => 'bun', version: m => m[1] ?? 'latest'},
  {pattern: /\bsetup_(\d+|lts|current)\.x\b/, runtime: () => 'node', version: m => m[1] ?? ''},
  {pattern: /\bnvm\s+(?:install|use)\s+(--lts|v?\d[\w.]*|node|stable|lts\/[\w*]+)/, runtime: () => 'node', version: m => (m[1] === '--lts' ? 'lts' : (m[1] ?? ''))},
  {pattern: /\bpyenv\s+install\s+(?:-\S+\s+)*(\d[\w.]*)/, runtime: () => 'python', version: m => m[1] ?? ''},
  {pattern: /\b(NODE|BUN|PYTHON|GO|RUBY)_VERSION=["']?(v?\d[\w.]*|latest|lts)/, runtime: m => (m[1] ?? '').toLowerCase() as Runtime, version: m => m[2] ?? ''},
];

/** The versions the shell text installs; `first` is the line its first line is on. */
function fromShell(file: string, text: string, first: number, source: Site['source']): Site[] {
  return text.split('\n').flatMap((l, i) =>
    l.trim().startsWith('#')
      ? []
      : COMMANDS.flatMap(c => {
          const m = l.match(c.pattern);
          return m ? site(c.runtime(m), c.version(m), file, first + i, source) : [];
        })
  );
}

/** The runtime and tag an image reference names; a digest with no tag is pinned and names none. */
function fromImage(image: string, file: string, line: number, source: Site['source']): Site[] {
  const [ref = '', digest] = image.split('@');
  const colon = ref.lastIndexOf(':');
  const tagged = colon > ref.lastIndexOf('/');
  const name = (tagged ? ref.slice(0, colon) : ref).replace(/^(docker\.io\/)?(library\/)?/, '');
  const runtime = IMAGES[name];
  if (!runtime || (!tagged && digest !== undefined)) return [];
  const tag = tagged ? ref.slice(colon + 1) : 'latest';
  if (tag.includes('$')) return [];
  const version = /^v?\d+(\.\d+)*/.exec(tag)?.[0];
  // A tag with no number, such as `alpine`, moves with every release.
  if (version === undefined) return [{runtime, version: tag, floating: true, file, line, source}];
  return site(runtime, version, file, line, source);
}

function fromDockerfile(file: string, text: string): Site[] {
  const args = new Map<string, string>();
  const stages = new Set<string>();
  const sites: Site[] = [];
  text.split('\n').forEach((raw, i) => {
    const l = raw.trim();
    const arg = /^ARG\s+(\w+)=["']?([^"'\s]+)/i.exec(l);
    if (arg) args.set(arg[1] ?? '', arg[2] ?? '');
    const from = /^FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/i.exec(l);
    if (!from) return;
    const image = (from[1] ?? '').replace(/\$\{?(\w+)(?::-[^}]*)?\}?/g, (all, name: string) => args.get(name) ?? all);
    if (!stages.has(image)) sites.push(...fromImage(image, file, i + 1, 'image'));
    if (from[2]) stages.add(from[2]);
  });
  return [...sites, ...fromShell(file, text, 1, 'image')];
}

/** The sites in a version file, install script or Dockerfile; none in any other file. */
export function fileSites(file: string, text: string): Site[] {
  if (isVersionFile(file)) return fromVersionFile(file, text);
  if (isDockerfile(file)) return fromDockerfile(file, text);
  if (isInstallScript(file)) return fromShell(file, text, 1, 'script');
  return [];
}

export function workflowSites(workflow: Workflow, text: string): Site[] {
  return workflow.jobs.flatMap(job => {
    const resolve = (v: string) => v.replace(/\$\{\{\s*env\.(\w+)\s*\}\}/g, (all, name: string) => job.env[name] ?? all);
    const container = job.container === '' ? [] : fromImage(resolve(job.container), workflow.file, lineOf(text, job.container), 'workflow');
    const steps = job.steps.flatMap(step => {
      const setup = SETUP_ACTIONS.find(([action]) => action.test(step.uses));
      const input = setup ? resolve(step.with[`${setup[1]}-version`] ?? '') : '';
      // Several lines ask for several versions on purpose, as a matrix does.
      const named = setup && !input.trim().includes('\n') ? site(setup[1], input, workflow.file, lineOf(text, `${setup[1]}-version`, step.line), 'workflow') : [];
      const script = step.run === '' ? [] : fromShell(workflow.file, step.run, step.line, 'workflow');
      return [...named, ...script];
    });
    return [...container, ...steps];
  });
}
