import {credentialPlan, findHarness, NO_ENGINE_IMAGE} from '../../adapters';
import {planUnit} from '../../supervisor';
import type {CommandContext} from '../command';
import {reposOf} from '../multi';

function refuse(reason: string): void {
  console.error(`supervise --unit: ${reason}`);
  process.exitCode = 1;
}

/** Prints the definition and installs nothing: what a machine runs at start is the owner's decision. */
export function printUnit(ctx: CommandContext): void {
  if (ctx.values.repos === undefined) { refuse('pass --repos PATH,PATH'); return; }
  const repos = reposOf(ctx);
  const configs = repos.map(path => ctx.at(path).config);
  const docker = configs.filter(c => c.sandbox === 'docker');
  const image = docker.map(c => c.sandbox_engine_image).find(Boolean);
  if (docker.length && !image) { refuse(NO_ENGINE_IMAGE); return; }
  const variables = configs.flatMap(c => credentialPlan(c, findHarness(c.harness)).variables);
  const plan = planUnit({repos, variables, platform: ctx.deps.platform ?? process.platform, container: image ? {image} : null});
  if (!plan.ok) { refuse(plan.reason); return; }
  const {ok: _ok, ...out} = plan;
  console.log(ctx.values.json ? JSON.stringify(out) : out.text);
}
