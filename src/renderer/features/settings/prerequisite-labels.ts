import type { Prerequisite } from '@shared/domain';

/** What Settings → Prerequisites and first-run setup call each check. */
export const PREREQUISITE_LABEL: Record<Prerequisite['id'], string> = {
  claude: 'Claude Code',
  gh: 'GitHub CLI (gh)',
  repos: 'Repo folders',
};
