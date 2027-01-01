import {forgerPath, type SkillMapping} from '../config';
import {flavourMapping, loadDefinition, loadFlavour, loadOverlay, mergeOverlay, NO_TICKET} from '../pipeline';
import {formatSkills, loadPresets, offerPresets, resolveSkills} from '../packs';
import type {Command} from './command';

export const skills: Command = {
  name: 'skills',
  needs: 'config',
  flags: ['json', 'presets'],
  help: `  skills [--json] [--presets]
                   Resolve each skill slot to its skills-map entry, else the config's flavour (for a
                   ticket with no labels and no paths), else the built-in fallback;
                   --presets lists the presets whose skill collection is installed`,
  run(ctx) {
    const {values, config, pluginRoot, projectRoot, installedSkills, collectionRoots} = ctx;
    const installed = installedSkills();
    const presets = loadPresets(pluginRoot);
    const env = {projectRoot, roots: [...collectionRoots(), pluginRoot], pluginRoot, presets};
    const flavourSkills = (): Record<string, SkillMapping> => {
      try {
        return flavourMapping(loadFlavour(pluginRoot, forgerPath(projectRoot, '.forger'), config.flavour), NO_TICKET, installed, env);
      } catch (e) {
        ctx.err(`skills: ${(e as Error).message}; using the built-in steps`);
        return {};
      }
    };
    const stageSlots = () => {
      try {
        const merged = mergeOverlay(loadDefinition(pluginRoot), loadOverlay(forgerPath(projectRoot, '.forger')));
        return {
          added: merged.added.map(a => ({slot: a.slot, usedBy: a.command, builtin: ''})),
          staged: merged.definition.stages.flatMap(s => s.slots.map(x => x.slot)),
        };
      } catch (e) {
        ctx.err(`skills: ${(e as Error).message}; listing forger's own slots only`);
        return {};
      }
    };
    const out = values.presets ? offerPresets(presets, installed) : resolveSkills({...flavourSkills(), ...config.skills}, installed, {...env, ...stageSlots()});
    if (values.json) ctx.out(JSON.stringify(out));
    else if (values.presets) ctx.out((out as ReturnType<typeof offerPresets>).map(p => `${p.name}: ${p.description}`).join('\n') || 'no preset matches an installed skill collection');
    else ctx.out(formatSkills(out as ReturnType<typeof resolveSkills>));
  },
};
