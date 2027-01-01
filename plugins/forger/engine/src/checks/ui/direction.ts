/**
 * `ui.direction`: the design direction file (DESIGN.md) and the token files say
 * the same colours, and each text pair the file declares meets WCAG AA. Only a
 * small part of the format is read: colours, type, component pairs and the
 * headings the reasons sit under. Pure.
 */

import type {Gap} from '../gaps';
import type {Finding} from '../waivers';
import {blankComments, type UiSourceFile} from './tokens';

export const DIRECTION_OPINION = 'ui.direction';

const AA_NORMAL = 4.5;
const AA_LARGE = 3;

type Node = Record<string, unknown>;

interface TypeRole {
  /** Pixels, when the size is given in px, pt or rem. */
  size: number | null;
  weight: number | null;
}

export interface DesignDirection {
  /** Dotted names under `colors`, each with its value, references followed. */
  colours: Map<string, string>;
  type: Map<string, TypeRole>;
  /** Components that declare both a text and a background colour. */
  pairs: Array<{name: string; text: string; background: string; type: string | null}>;
  headings: string[];
}

const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && !Array.isArray(v);

const FRONT_MATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

function headingsOf(body: string): string[] {
  const prose = body.replace(/^(```|~~~)[\s\S]*?^\1/gm, '');
  return [...prose.matchAll(/^##[ \t]+(.+?)[ \t]*$/gm)].map(m => m[1] ?? '');
}

function leaves(node: unknown, path: string[] = []): Array<[string, string]> {
  if (typeof node === 'string') return [[path.join('.'), node.trim()]];
  if (node === null && path.length > 0) return [[path.join('.'), '']];
  return isNode(node) ? Object.entries(node).flatMap(([k, v]) => leaves(v, [...path, k])) : [];
}

const REFERENCE = /^\{([^}]+)\}$/;

/** Follows `{colors.x}`; a reference that leads nowhere is returned as written. */
function follow(value: string, colours: Map<string, string>, depth = 0): string {
  const name = REFERENCE.exec(value)?.[1]?.replace(/^colors\./, '');
  const next = name === undefined ? undefined : colours.get(name);
  return next === undefined || depth > 8 ? value : follow(next, colours, depth + 1);
}

function pixels(size: unknown): number | null {
  if (typeof size === 'number') return size;
  const m = typeof size === 'string' ? /^([\d.]+)(px|pt|rem)$/.exec(size.trim()) : null;
  if (!m) return null;
  return Number(m[1]) * (m[2] === 'rem' ? 16 : m[2] === 'pt' ? 4 / 3 : 1);
}

/** Throws when the front matter is not a YAML map; a file with none declares nothing. */
export function parseDirection(raw: string): DesignDirection {
  const front = FRONT_MATTER.exec(raw);
  const parsed: unknown = front ? Bun.YAML.parse(front[1] ?? '') : null;
  if (parsed !== null && !isNode(parsed)) throw new Error('the front matter is not a map');
  const root = parsed ?? {};
  const declared = new Map(leaves(root.colors));
  const colours = new Map([...declared].map(([name, value]) => [name, follow(value, declared)]));
  const type = new Map(
    Object.entries(isNode(root.typography) ? root.typography : {}).map(([name, role]): [string, TypeRole] => {
      const r = isNode(role) ? role : {};
      const weight = Number(r.fontWeight);
      return [name, {size: pixels(r.fontSize), weight: Number.isFinite(weight) ? weight : null}];
    })
  );
  const pairs = Object.entries(isNode(root.components) ? root.components : {}).flatMap(([name, c]) => {
    if (!isNode(c) || typeof c.textColor !== 'string' || typeof c.backgroundColor !== 'string') return [];
    const role = typeof c.typography === 'string' ? (REFERENCE.exec(c.typography)?.[1]?.replace(/^typography\./, '') ?? null) : null;
    return [{name, text: follow(c.textColor.trim(), declared), background: follow(c.backgroundColor.trim(), declared), type: role}];
  });
  return {colours, type, pairs, headings: headingsOf(raw.slice(front?.[0].length ?? 0))};
}

type Rgba = [number, number, number, number];

const NAMED: Record<string, Rgba> = {black: [0, 0, 0, 1], white: [255, 255, 255, 1], transparent: [0, 0, 0, 0]};

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const channel = (n: number): number => {
    const k = (n + h / 30) % 12;
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [channel(0), channel(8), channel(4)];
}

/** Hex, rgb(), hsl() and a few names; null for a form this does not compute. */
export function parseColour(value: string): Rgba | null {
  const v = value.trim().toLowerCase();
  if (NAMED[v]) return NAMED[v];
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(v)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map(c => c + c).join('') : hex;
    const at = (i: number): number => parseInt(full.slice(i, i + 2), 16);
    return [at(0), at(2), at(4), full.length === 8 ? at(6) / 255 : 1];
  }
  const fn = /^(rgb|hsl)a?\(([^()]*)\)$/.exec(v);
  const parts = fn?.[2]?.split(/[\s,/]+/).filter(p => p !== '');
  if (!fn || !parts || parts.length < 3 || parts.length > 4 || parts.some(p => !/^-?[\d.]+(%|deg)?$/.test(p))) return null;
  const num = (i: number, whole: number): number => {
    const p = parts[i] ?? '0';
    return p.endsWith('%') ? (parseFloat(p) / 100) * whole : parseFloat(p);
  };
  const alpha = parts.length === 4 ? num(3, 1) : 1;
  if (fn[1] === 'rgb') return [num(0, 255), num(1, 255), num(2, 255), alpha];
  return [...hslToRgb(((parseFloat(parts[0] ?? '0') % 360) + 360) % 360, num(1, 1), num(2, 1)), alpha];
}

function luminance([r, g, b]: Rgba): number {
  const linear = (c: number): number => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG contrast of a text colour over an opaque background; translucent text is laid over it first. */
export function contrast(text: Rgba, background: Rgba): number {
  const a = text[3];
  const mix = (i: 0 | 1 | 2): number => text[i] * a + background[i] * (1 - a);
  const [hi, lo] = [luminance([mix(0), mix(1), mix(2), 1]), luminance(background)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** `onSurface`, `color-on-surface` and `light.on-surface` are one name: a theme redefines a token. */
function tokenName(name: string): string {
  return name
    .replace(/^(?:light|dark)\./, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[._]/g, '-')
    .replace(/^colou?rs?-/, '');
}

interface Definition {
  path: string;
  line: number;
  value: string;
}

/** Custom properties and SCSS variables of the token files, by name, with aliases followed. */
function tokenDefinitions(files: UiSourceFile[]): Map<string, Definition[]> {
  const written = new Map<string, Definition[]>();
  for (const {path, content} of files) {
    const source = blankComments(content);
    for (const m of source.matchAll(/(--|\$)([\w-]+)\s*:\s*([^;{}\n]+)/g)) {
      const key = `${m[1]}${m[2]}`;
      const value = (m[3] ?? '').replace(/!(?:default|important)/g, '').trim();
      written.set(key, [...(written.get(key) ?? []), {path, line: source.slice(0, m.index).split('\n').length, value}]);
    }
  }
  const resolve = (d: Definition, depth: number): Definition[] => {
    const alias = /^(?:var\(\s*(--[\w-]+)\s*\)|(\$[\w-]+))$/.exec(d.value);
    if (!alias) return [d];
    return depth > 8 ? [] : (written.get(alias[1] ?? alias[2] ?? '') ?? []).flatMap(next => resolve(next, depth + 1));
  };
  const named = new Map<string, Definition[]>();
  for (const [key, definitions] of written) {
    const name = tokenName(key.replace(/^(?:--|\$)/, ''));
    named.set(name, [...(named.get(name) ?? []), ...definitions.flatMap(d => resolve(d, 0))]);
  }
  return named;
}

/** Whether two written values are the same colour; null when the two forms cannot be compared. */
function sameColour(a: string, b: string): boolean | null {
  const [x, y] = [parseColour(a), parseColour(b)];
  if (x && y) return x.every((c, i) => Math.abs(c - (y[i] ?? 0)) < (i === 3 ? 0.005 : 1));
  const plain = (v: string): string => v.toLowerCase().replace(/\s+/g, '');
  if (plain(a) === plain(b)) return true;
  const form = (v: string): string | undefined => /^([a-z-]+)\(/.exec(plain(v))?.[1];
  return !x && !y && form(a) !== undefined && form(a) === form(b) ? false : null;
}

export interface DirectionReport {
  findings: Finding[];
  gaps: Gap[];
}

/** `file` is the direction file and `tokens` the contents of the token files. */
export function checkDirection(file: UiSourceFile, tokens: UiSourceFile[]): DirectionReport {
  const findings: Finding[] = [];
  const gaps: Gap[] = [];
  const lines = file.content.split('\n');
  const lineOf = (key: string): number => Math.max(1, lines.findIndex(l => l.trimStart().startsWith(`${key}:`)) + 1);
  const finding = (key: string, rule: string, detail: string): void => void findings.push({file: file.path, line: lineOf(key), rule, opinion: DIRECTION_OPINION, detail});
  const gap = (detail: string): void => void gaps.push({file: file.path, opinion: DIRECTION_OPINION, modality: 'SHOULD', detail});

  let direction: DesignDirection;
  try {
    direction = parseDirection(file.content);
  } catch (e) {
    finding('---', 'direction-unreadable', `the front matter cannot be read: ${(e as Error).message}`);
    return {findings, gaps};
  }

  const definitions = tokenDefinitions(tokens);
  const unmatched: string[] = [];
  for (const [name, value] of direction.colours) {
    if (value === '') {
      gap(`colors.${name} has no value; quote a hex colour, because YAML reads an unquoted # as a comment`);
      continue;
    }
    const defined = definitions.get(tokenName(name)) ?? [];
    if (defined.length === 0) {
      unmatched.push(name);
      continue;
    }
    const answers = defined.map(d => sameColour(value, d.value));
    if (answers.includes(true)) continue;
    const other = defined[answers.indexOf(false)];
    if (other) {
      finding(name.split('.').at(-1) ?? name, 'direction-colour-differs', `colors.${name} is ${value} here and ${other.value} in ${other.path}:${other.line}; make them agree`);
    } else gap(`colors.${name} (${value}) cannot be compared with ${defined[0]?.value} in ${defined[0]?.path}`);
  }
  if (unmatched.length > 0) gap(`no token file defines these colours, so nothing compares them: ${unmatched.join(', ')}`);

  for (const pair of direction.pairs) {
    const [text, background] = [parseColour(pair.text), parseColour(pair.background)];
    if (!text || !background || background[3] < 1) {
      gap(`components.${pair.name}: the contrast of ${pair.text} on ${pair.background} cannot be computed`);
      continue;
    }
    const role = pair.type === null ? undefined : direction.type.get(pair.type);
    const size = role?.size ?? 0;
    const needed = size >= 24 || (size >= 18.66 && (role?.weight ?? 0) >= 700) ? AA_LARGE : AA_NORMAL;
    const ratio = contrast(text, background);
    if (ratio < needed) {
      // Rounded down, so a ratio just under the limit never prints as the limit.
      finding(pair.name, 'direction-low-contrast', `components.${pair.name}: ${pair.text} on ${pair.background} is ${(Math.floor(ratio * 100) / 100).toFixed(2)}:1, below the WCAG AA ${needed}:1`);
    }
  }
  return {findings, gaps};
}
