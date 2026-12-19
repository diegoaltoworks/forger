/**
 * The workflow that merges a dependency bot's pull request once CI is green.
 * Generated, not copied: the pull-request workflows to wait for and the bot
 * accounts differ per project. Pure over the file texts; the callers read and
 * write.
 */

import {existsSync, readdirSync, readFileSync} from 'fs';
import {join} from 'path';

import {detectLayout, loadConfig, toPhysical} from '../config';
import {onGithubTracker} from '../tracker';

export const DEPENDENCY_MERGE_PATH = '.github/workflows/dependency-merge.yml';
export const DEPENDENCY_MERGE_OPINION = 'safety.dependency-merge';

const WORKFLOWS_DIR = '.github/workflows';

export type Bot = 'renovate' | 'dependabot';

const BOT_CONFIGS: Record<Bot, string[]> = {
  renovate: ['renovate.json', 'renovate.json5', '.renovaterc', '.renovaterc.json', '.github/renovate.json', '.github/renovate.json5', '.gitlab/renovate.json', '.gitlab/renovate.json5'],
  dependabot: ['.github/dependabot.yml', '.github/dependabot.yaml'],
};

/** The dependency bots the project has a configuration file for, with the file. */
export function configuredBots(root: string): {bot: Bot; file: string}[] {
  return (Object.keys(BOT_CONFIGS) as Bot[]).flatMap(bot => {
    const file = BOT_CONFIGS[bot].find(f => existsSync(join(root, f)));
    return file ? [{bot, file}] : [];
  });
}

const BOT_ACCOUNT: Record<Bot, string> = {renovate: 'renovate[bot]', dependabot: 'dependabot[bot]'};

/** The accounts whose pull requests the project's configured bots open; none when no bot is configured. */
export function botLogins(root: string): string[] {
  return configuredBots(root).map(({bot}) => BOT_ACCOUNT[bot]).sort();
}

interface WorkflowRunTrigger {
  workflow_run?: {workflows?: unknown};
}

/** The name GitHub gives a workflow that runs on `pull_request`: its `name:`, else its path. Null for any other workflow. */
function pullRequestWorkflowName(file: string, text: string): string | null {
  let doc: unknown;
  try {
    doc = Bun.YAML.parse(text);
  } catch {
    return null;
  }
  if (typeof doc !== 'object' || doc === null) return null;
  const root = doc as Record<string, unknown>;
  const triggers = root.on ?? root.true;
  const onPullRequest =
    typeof triggers === 'string' ? triggers === 'pull_request'
    : Array.isArray(triggers) ? triggers.includes('pull_request')
    : typeof triggers === 'object' && triggers !== null && 'pull_request' in triggers;
  if (!onPullRequest) return null;
  return typeof root.name === 'string' && root.name.trim() !== '' ? root.name.trim() : `${WORKFLOWS_DIR}/${file}`;
}

/** The names of the project's workflows that run on `pull_request`, sorted. */
export function pullRequestWorkflows(root: string): string[] {
  const dir = join(root, WORKFLOWS_DIR);
  if (!existsSync(dir)) return [];
  const names = readdirSync(dir)
    .filter(f => /\.ya?ml$/.test(f))
    .flatMap(f => {
      const name = pullRequestWorkflowName(f, readFileSync(join(dir, f), 'utf-8'));
      return name === null ? [] : [name];
    });
  return [...new Set(names)].sort();
}

/** The workflow names a dependency merge file waits for; empty when it lists none it can read. */
export function listedWorkflows(text: string): string[] {
  try {
    const doc = Bun.YAML.parse(text) as {on?: WorkflowRunTrigger; true?: WorkflowRunTrigger} | null;
    const list = (doc?.on ?? doc?.true)?.workflow_run?.workflows;
    return Array.isArray(list) ? list.filter((w): w is string => typeof w === 'string') : [];
  } catch {
    return [];
  }
}

interface DependencyMergeInput {
  workflows: string[];
  bots: string[];
  /** Where the config that names the base branch is, in the repository. */
  configPath: string;
}

function yamlList(items: string[]): string {
  return `[${items.map(i => JSON.stringify(i)).join(', ')}]`;
}

/** The workflow file. Event values reach the script only through `env`; nothing of the pull request is checked out. */
function renderDependencyMerge({workflows, bots, configPath}: DependencyMergeInput): string {
  const actors = JSON.stringify(bots);
  return `name: Dependency merge

# Written by forger setup (safety.dependency-merge). It merges a dependency bot's pull request once every check on
# its head commit is green, and posts forger/verify for it. A project that does not want it waives the opinion.

on:
  workflow_run: # zizmor: ignore[dangerous-triggers] runs no pull request code; it only reads the CI result and merges a dependency bot pull request on the tested commit
    workflows: ${yamlList(workflows)}
    types: [completed]

permissions:
  contents: read

concurrency:
  group: dependency-merge-\${{ github.event.workflow_run.head_sha }}
  cancel-in-progress: false

jobs:
  merge:
    if: \${{ github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.event == 'pull_request' && github.event.workflow_run.head_repository.full_name == github.repository && contains(fromJSON('${actors}'), github.event.workflow_run.actor.login) }}
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
      statuses: write
    steps:
      # Nothing is checked out: the pull request's code never runs here, only API calls about it.
      - name: Merge a dependency bot pull request that passed CI
        env:
          GH_TOKEN: \${{ github.token }}
          GH_REPO: \${{ github.repository }}
          HEAD_SHA: \${{ github.event.workflow_run.head_sha }}
          CONFIG_PATH: ${configPath}
          BOTS: '${actors}'
        run: |
          set -euo pipefail
          default_branch=$(gh api "repos/$GH_REPO" --jq '.default_branch')
          base=$(gh api "repos/$GH_REPO/contents/$CONFIG_PATH?ref=$default_branch" --jq '.content' | base64 -d | jq -r '.base_branch // "main"') || base=""
          [ -n "$base" ] || { echo "cannot read the base branch from $CONFIG_PATH; nothing to do"; exit 0; }
          open=$(gh api "repos/$GH_REPO/commits/$HEAD_SHA/pulls" --jq '[.[] | select(.state == "open")]')
          [ "$(echo "$open" | jq 'length')" -eq 1 ] || { echo "not exactly one open pull request on $HEAD_SHA; nothing to do"; exit 0; }
          number=$(echo "$open" | jq -r '.[0].number')
          pr=$(gh api "repos/$GH_REPO/pulls/$number")
          ok=$(echo "$pr" | jq -r --arg repo "$GH_REPO" --arg base "$base" --arg sha "$HEAD_SHA" --argjson bots "$BOTS" '
            .state == "open" and (.user.login as $author | $bots | index($author) != null) and .head.repo.full_name == $repo
            and .base.ref == $base and .head.sha == $sha')
          [ "$ok" = "true" ] || { echo "pull request $number is not a dependency bot pull request from this repository on the tested commit; nothing to do"; exit 0; }
          not_green=$(gh api --paginate "repos/$GH_REPO/commits/$HEAD_SHA/check-runs?per_page=100" \\
            --jq '.check_runs[] | select(.name != "forger/verify" and (.status != "completed" or (.conclusion != "success" and .conclusion != "skipped" and .conclusion != "neutral"))) | .name')
          [ -z "$not_green" ] || { echo "checks not green: $not_green"; exit 0; }
          bad_statuses=$(gh api --paginate "repos/$GH_REPO/commits/$HEAD_SHA/status?per_page=100" \\
            --jq '.statuses[] | select(.context != "forger/verify" and .state != "success") | .context')
          [ -z "$bad_statuses" ] || { echo "statuses not green: $bad_statuses"; exit 0; }
          # A branch behind its base cannot merge. One rebase request per run, for the oldest behind pull request
          # of the dependency bot, so the open ones land in turn instead of racing each other.
          if [ "$(echo "$pr" | jq -r '.mergeable_state')" = "behind" ] && [ "$(echo "$pr" | jq -r '.user.login')" = "dependabot[bot]" ]; then
            oldest=""
            for n in $(gh api "repos/$GH_REPO/pulls?state=open&base=$base&sort=created&direction=asc&per_page=100" \\
              | jq -r --arg repo "$GH_REPO" '.[] | select(.user.login == "dependabot[bot]" and .head.repo.full_name == $repo) | .number'); do
              if [ "$(gh api "repos/$GH_REPO/pulls/$n" --jq '.mergeable_state')" = "behind" ]; then oldest=$n; break; fi
            done
            [ -n "$oldest" ] || oldest=$number
            gh pr comment "$oldest" --body "@dependabot rebase"
            echo "pull request $oldest is behind $base; asked the dependency bot to rebase it"
            exit 0
          fi
          gh api "repos/$GH_REPO/statuses/$HEAD_SHA" -f state=success -f context=forger/verify \\
            -f description="Dependency update merged on green CI without a forger ticket"
          gh pr merge "$number" --squash --delete-branch --match-head-commit "$HEAD_SHA"
`;
}

/** The generated file for a project, or null when there is nothing to wait for or the project is not on GitHub. */
export function dependencyMergeFile(root: string): string | null {
  let github: boolean;
  try {
    github = onGithubTracker(loadConfig(root));
  } catch {
    return null;
  }
  const workflows = pullRequestWorkflows(root);
  if (!github || workflows.length === 0) return null;
  const bots = botLogins(root);
  return renderDependencyMerge({workflows, bots: bots.length > 0 ? bots : ['dependabot[bot]'], configPath: toPhysical(detectLayout(root), '.forger/workloop.config.json')});
}

/** The files a pack has that are written for the project, not copied. */
export function generatedPackFiles(root: string, packId: string): {target: string; content: string}[] {
  if (packId !== 'safety') return [];
  const content = dependencyMergeFile(root);
  return content === null ? [] : [{target: DEPENDENCY_MERGE_PATH, content}];
}
