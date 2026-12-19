import type {WorkloopConfig} from '../config';

/** Whether the project's tickets live on GitHub issues, the tracker the dependency merge workflow serves. */
export function onGithubTracker(config: WorkloopConfig): boolean {
  return config.tracker.kind === 'github';
}
