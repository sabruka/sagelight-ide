import type { WorkspaceSnapshot } from '@shared/domain';

/** Done: a Space's Claude finished. Waiting: it needs the owner. */
export type Chime = 'done' | 'waiting';

/**
 * The chime a Workspace change calls for: a Space whose Claude just turned Done or Needs you. Several at once make one
 * chime, Needs you over Done. With no before (the first look), nothing chimes.
 */
export function chimeFor(before: WorkspaceSnapshot | null, after: WorkspaceSnapshot): Chime | null {
  if (before === null) return null;
  const was = new Map(before.spaces.map((space) => [space.id, space.agent]));
  const turned = (state: Chime) => after.spaces.some((space) => space.agent === state && was.get(space.id) !== state);
  if (turned('waiting')) return 'waiting';
  return turned('done') ? 'done' : null;
}
