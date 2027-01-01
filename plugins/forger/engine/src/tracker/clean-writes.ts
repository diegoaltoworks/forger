import type {CommandResult, Tracker, TrackerWrite, WholeResult} from '../ports';

/** The write with every free text in it cleaned. Labels and references are names, so they stay as they are. Pure. */
function cleanWrite(write: TrackerWrite, clean: (text: string) => string): TrackerWrite {
  switch (write.kind) {
    case 'file':
      return {...write, title: clean(write.title), body: clean(write.body)};
    case 'comment':
    case 'body':
      return {...write, body: clean(write.body)};
    case 'close':
      return {...write, comment: clean(write.comment)};
    default:
      return write;
  }
}

/** The tracker with each text cleaned before it is written, so no caller can forget to. */
export function cleanWrites(tracker: Tracker, clean: (text: string) => string): Tracker {
  function apply(write: TrackerWrite): string;
  function apply(write: TrackerWrite, how: WholeResult): CommandResult;
  function apply(write: TrackerWrite, how?: WholeResult): string | CommandResult {
    const cleaned = cleanWrite(write, clean);
    return how ? tracker.apply(cleaned, how) : tracker.apply(cleaned);
  }
  return {...tracker, apply};
}
