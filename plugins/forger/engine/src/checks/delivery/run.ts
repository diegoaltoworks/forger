/**
 * The I/O half of `check delivery`: reads the deliver file and reports what is
 * wrong with it, or not yet written. It runs none of the commands the file
 * names.
 */

import {existsSync, readFileSync} from 'fs';

import {forgerPath} from '../../config';
import type {Gap} from '../gaps';
import type {Finding} from '../waivers';
import {DELIVER_PATH, NOT_CONFIGURED, configuredGaps, isConfigured, parseDeliverConfig} from './config';

export function runDeliveryCheckOutput(projectRoot: string): {findings: Finding[]; gaps: Gap[]} {
  const file = forgerPath(projectRoot, DELIVER_PATH);
  if (!existsSync(file)) throw new Error(`${DELIVER_PATH} not found; the delivery pack's config is required`);
  const {config, findings} = parseDeliverConfig(readFileSync(file, 'utf-8'));
  return {findings, gaps: config === null ? [] : configuredGaps(config)};
}

export function runDeliveryCheck(projectRoot: string): Finding[] {
  return runDeliveryCheckOutput(projectRoot).findings;
}

/** What `setup` says after installing the pack; null once the project has written its check, or with no readable file. */
export function deliveryNotConfigured(projectRoot: string): string | null {
  const file = forgerPath(projectRoot, DELIVER_PATH);
  if (!existsSync(file)) return null;
  const {config} = parseDeliverConfig(readFileSync(file, 'utf-8'));
  return config === null || isConfigured(config) ? null : `${DELIVER_PATH}: ${NOT_CONFIGURED}`;
}
