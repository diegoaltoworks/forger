import {credentialPlan, findHarness, NO_ENGINE_IMAGE} from '../../adapters';
import {planUnit, type UnitPlan} from '../../supervisor';
import type {CommandContext} from '../command';
import {reposOf} from '../multi';

type UnitPlanOk = Extract<UnitPlan, {ok: true}>;

/** The definition for the repositories named, or null after refusing. */
export function unitPlanOf(ctx: CommandContext, flag: string): {plan: UnitPlanOk; repos: string[]; variables: string[]} | null {
  const refuse = (reason: string): null => {
    console.error(`supervise ${flag}: ${reason}`);
    process.exitCode = 1;
    return null;
  };
  if (ctx.values.repos === undefined) return refuse('pass --repos PATH,PATH');
  const repos = reposOf(ctx);
  const configs = repos.map(path => ctx.at(path).config);
  const docker = configs.filter(c => c.sandbox === 'docker');
  const image = docker.map(c => c.sandbox_engine_image).find(Boolean);
  if (docker.length && !image) return refuse(NO_ENGINE_IMAGE);
  const variables = configs.flatMap(c => credentialPlan(c, findHarness(c.harness)).variables);
  const plan = planUnit({repos, variables, platform: ctx.deps.platform ?? process.platform, container: image ? {image} : null});
  if (!plan.ok) return refuse(plan.reason);
  return {plan, repos, variables};
}

/** Prints the definition and installs nothing: `--install` is the flag that does. */
export function printUnit(ctx: CommandContext): void {
  const found = unitPlanOf(ctx, '--unit');
  if (!found) return;
  const {ok: _ok, ...out} = found.plan;
  console.log(ctx.values.json ? JSON.stringify(out) : out.text);
}
