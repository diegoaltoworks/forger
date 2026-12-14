import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const REPO = join(import.meta.dir, '..', '..', '..', '..', '..');
const PROJECTS = ['plugins/forger/engine/tsconfig.json', 'tools/brand/tsconfig.json'];
const FLAGS = ['strict', 'noUnusedLocals', 'noUnusedParameters', 'noImplicitReturns', 'noFallthroughCasesInSwitch', 'noImplicitOverride', 'exactOptionalPropertyTypes'];

describe('the compiler flags of the two TypeScript projects', () => {
  for (const project of PROJECTS) {
    test(`both projects compile with the strict flags on (${project})`, () => {
      const options = (JSON.parse(readFileSync(join(REPO, project), 'utf8')) as {compilerOptions: Record<string, unknown>}).compilerOptions;
      for (const flag of FLAGS) expect({project, flag, value: options[flag]}).toEqual({project, flag, value: true});
    });
  }
});
