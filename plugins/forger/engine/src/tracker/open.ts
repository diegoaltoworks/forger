/** The tracker for the configured kind. */

import {backlogReader, queueHome, type WorkloopConfig} from '../config';
import {capturing, type CapturingRunner, type CommandRunner, type Tracker} from '../ports';
import {cleanWrites} from './clean-writes';
import {githubTracker} from './github-tracker';
import {jiraTracker} from './jira/tracker';

/** A ticket named by a number is read from GitHub for the kinds on GitHub; the kinds differ in where the queue is. Jira reads its own project. Every text it writes goes through `clean` first; a test holds each caller to give one. */
export function openTracker(config: Pick<WorkloopConfig, 'tracker'> & Partial<Pick<WorkloopConfig, 'base_branch'>>, run: CommandRunner, capture: CapturingRunner = capturing(run), clean?: (text: string) => string): Tracker {
  const tracker = backlogReader(config) === 'jira' ? jiraTracker(capture, config.tracker) : githubTracker(run, capture, queueHome(config), config.base_branch);
  return clean ? cleanWrites(tracker, clean) : tracker;
}
