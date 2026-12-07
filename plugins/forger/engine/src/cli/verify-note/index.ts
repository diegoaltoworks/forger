import {existsSync, readFileSync} from 'fs';

import {copyRecord, evidenceHolds, keepJudgement, parseCommandLog, parseVerifyRun, takeNote, VERIFY_RUN_VAR} from '../../loop';
import type {Command} from '../command';

const USAGE = 'Usage: verify-note --criterion ID --result met|not_met|cannot_tell [--evidence KIND:REF]... [--missing WHY]';

export const verifyNote: Command = {
  name: 'verify-note',
  needs: 'none',
  flags: ['criterion', 'result', 'evidence', 'missing'],
  help: `  verify-note --criterion ID --result met|not_met|cannot_tell [--evidence KIND:REF]... [--missing WHY]
                   For the verifier of a running verify only: keep one criterion's judgement for the head
                   being verified, so a second attempt judges only the rest. KIND is file, command, test or
                   screenshot, and the evidence is checked as a final verdict's is; cannot_tell needs
                   --missing. Exit 1, nothing kept, outside a verify run or when the judgement does not count`,
  run(ctx) {
    const refuse = (message: string) => {
      console.error(`verify-note: ${message}`);
      process.exitCode = 1;
    };
    const run = parseVerifyRun((ctx.deps.env ?? process.env)[VERIFY_RUN_VAR]);
    if (!run) return refuse('refused outside a verify run: only the verifier of a running verify reports a judgement');
    const {criterion, result, evidence, missing} = ctx.values;
    if (!criterion || !result) return refuse(USAGE);
    const commands = existsSync(run.log) ? parseCommandLog(readFileSync(run.log, 'utf-8')) : [];
    const record = copyRecord(run.root, commands);
    const noted = takeNote(run, {criterion, result, evidence: evidence ?? [], missing}, e => evidenceHolds(record, e));
    if ('refused' in noted) return refuse(noted.refused);
    keepJudgement(run.notes, noted.kept);
    console.log(`kept ${noted.kept.criterion}: ${noted.kept.verdict}`);
  },
};
