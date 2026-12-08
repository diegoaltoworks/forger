/**
 * What setup says about a dependency bot it finds: the settings that give the
 * bot the cooldown of the dependency pass and group the small updates. The
 * bot's configuration is the owner's file, so it is only ever looked for.
 */

import {existsSync} from 'fs';
import {join} from 'path';

export type Bot = 'renovate' | 'dependabot';

const CONFIGS: Record<Bot, string[]> = {
  renovate: ['renovate.json', 'renovate.json5', '.renovaterc', '.renovaterc.json', '.github/renovate.json', '.github/renovate.json5', '.gitlab/renovate.json', '.gitlab/renovate.json5'],
  dependabot: ['.github/dependabot.yml', '.github/dependabot.yaml'],
};

export interface BotAdvice {
  bot: Bot;
  file: string;
  cooldown: string;
  grouping: string;
}

const SETTINGS: Record<Bot, (days: number) => Pick<BotAdvice, 'cooldown' | 'grouping'>> = {
  renovate: days => ({
    cooldown: `"minimumReleaseAge": "${days} days"`,
    grouping: '"packageRules": [{"matchUpdateTypes": ["minor", "patch"], "groupName": "patch and minor"}]',
  }),
  dependabot: days => ({
    cooldown: `cooldown: {default-days: ${days}} (in each entry of updates)`,
    grouping: 'groups: {patch-and-minor: {update-types: [minor, patch]}} (in each entry of updates)',
  }),
};

export function botAdvice(root: string, cooldownDays: number): BotAdvice[] {
  return (Object.keys(CONFIGS) as Bot[]).flatMap(bot => {
    const file = CONFIGS[bot].find(f => existsSync(join(root, f)));
    return file ? [{bot, file, ...SETTINGS[bot](cooldownDays)}] : [];
  });
}

export function formatBotAdvice(advice: BotAdvice[]): string[] {
  return advice.flatMap(a => [`${a.bot} ${a.file}: setup does not edit it; for the same cooldown as deps.cooldown_days add ${a.cooldown}`, `${a.bot} ${a.file}: to group patch and minor updates add ${a.grouping}`]);
}
