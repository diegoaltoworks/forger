import {homedir} from 'os';
import {join} from 'path';

import {MIN_SECRET_LENGTH, execNotify, redact} from '../../adapters';
import {SECRET_PATTERNS} from '../../checks';
import {Logger, StatusIssueHalt, eventLine, parseAllEvents, postable, terminalEvent} from '../../loop';
import {tellOwner, type QueuedItem} from '../../supervisor';
import type {CommandContext} from '../command';
import {waitingSection} from '../supervisor';

const SECRET_NAME = /TOKEN|KEY|SECRET|PASS|CREDENTIAL|AUTH/i;

/** An ordinary value such as a user name goes only as a whole word, or it would cut into longer ones. */
function redactWords(text: string, values: string[]): string {
  return values
    .filter(v => v.length >= MIN_SECRET_LENGTH)
    .sort((a, b) => b.length - a.length)
    .reduce((out, v) => out.replace(new RegExp(`(?<![A-Za-z0-9_])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_])`, 'g'), '[redacted]'), text);
}

/** Takes out of a text every environment value, every token and the machine's own paths, before it is sent, logged or kept. */
export function scrubber(ctx: CommandContext, root: string): (text: string) => string {
  const env = Object.entries(ctx.deps.env ?? process.env).filter((e): e is [string, string] => e[1] !== undefined);
  const secrets = env.filter(([name]) => SECRET_NAME.test(name)).map(([, value]) => value);
  const others = env.filter(([name]) => !SECRET_NAME.test(name)).map(([, value]) => value);
  return text =>
    SECRET_PATTERNS.reduce(
      (out, p) => out.replace(new RegExp(p.re.source, `${p.re.flags.replace('g', '')}g`), '[redacted]'),
      // Paths first: the home and working folders are environment values too, and read better relative.
      redactWords(redact(postable(text, root, homedir()), secrets), others)
    );
}

/** Tells the owner what is new among a tick's queued items. A failure here is logged, never thrown. */
export function tell(ctx: CommandContext, repo: string, items: QueuedItem[]): void {
  if (items.length === 0) return;
  const scrub = scrubber(ctx, ctx.projectRoot);
  const warn = (text: string): void => new Logger(join(ctx.projectRoot, ctx.config.paths.log), line => console.error(line)).log('WARN', scrub(`supervise [${repo}] ${text}`));
  try {
    const {supervise} = ctx.config;
    const command = supervise.notify_command;
    const tracker = ctx.tracker();
    const issue = tracker.queue === 'tracker' ? new StatusIssueHalt(tracker, Date.now, undefined, scrub) : null;
    const now = new Date(ctx.deps.now?.() ?? Date.now());
    tellOwner({
      items: items.map(i => ({...i, text: scrub(i.text)})),
      events: parseAllEvents(ctx.stateStore.readEvents()),
      now,
      digestMinutes: supervise.digest_minutes,
      digest: () => scrub(waitingSection(ctx)),
      comment: issue && (text => issue.comment(text)),
      notify: command === undefined ? null : text => execNotify(command, ctx.projectRoot, text),
      record: item => ctx.stateStore.appendEvent(eventLine(terminalEvent('owner_told', 0, item.ticket, item.text, now, {item: item.kind})), now),
      warn,
    });
  } catch (err) {
    warn(`the owner could not be told: ${(err as Error).message}`);
  }
}
