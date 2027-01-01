/** How a ticket is linked in text on the tracker. Pure. */

import {jiraSettingsOf, type WorkloopConfig} from '../../config';
import {issueNumber} from '../decline';

/** `#12` is a link on GitHub as it stands; a Jira key needs its address. A name that is no issue stays as it is. */
export function ticketLink(config: Pick<WorkloopConfig, 'tracker'>, ticket: string): string {
  const issue = issueNumber(ticket);
  if (issue === null) return ticket;
  const jira = jiraSettingsOf(config);
  if (jira === null) return `#${issue}`;
  const key = `${jira.project}-${issue}`;
  return `[${key}](${jira.site.replace(/\/+$/, '')}/browse/${key})`;
}
