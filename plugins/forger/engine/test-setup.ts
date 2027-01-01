/**
 * Runs before every test file: the engine's own folder is a throwaway one, so no
 * test reads or writes the verdicts of the machine, and a suite run from inside
 * a worker's or a verifier's session does not take that session's identity.
 */

import {afterAll} from 'bun:test';
import {mkdtempSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

const home = mkdtempSync(join(tmpdir(), 'forger-state-home-'));
process.env.FORGER_STATE_HOME = home;
for (const name of ['FORGER_ROLE', 'FORGER_TICKET', 'FORGER_ITERATION', 'FORGER_WORKTREE', 'FORGER_VERIFY_RUN']) delete process.env[name];
afterAll(() => rmSync(home, {recursive: true, force: true}));
