/**
 * What setup says about a dependency bot it finds: the settings that give the
 * bot the cooldown of the dependency pass and group the small updates. The
 * bot's configuration is the owner's file, so it is only ever looked for.
 */

import {configuredBots, type Bot} from '../../dependency-merge';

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
  return configuredBots(root).map(({bot, file}) => ({bot, file, ...SETTINGS[bot](cooldownDays)}));
}

export function formatBotAdvice(advice: BotAdvice[]): string[] {
  return advice.flatMap(a => [`${a.bot} ${a.file}: setup does not edit it; for the same cooldown as deps.cooldown_days add ${a.cooldown}`, `${a.bot} ${a.file}: to group patch and minor updates add ${a.grouping}`]);
}
