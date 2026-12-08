// What a VPet does next. A pet has whatever actions its frame files name; `default`, when it has one, is its idle.

/** How long each frame shows, as in the game. */
export const FRAME_MS = 250;
/** How long an action lasts before the pet picks another: somewhere between these. */
export const ACTION_MS = { min: 6_000, max: 14_000 } as const;

const IDLE = 'default';

/** Idle half the time; otherwise any other action, never the one it is doing (unless it has only that one). */
export function nextAction(actions: readonly string[], current: string | null, random = Math.random): string | null {
  if (actions.length === 0) return null;
  const idles = random() < 0.5;
  if (idles && actions.includes(IDLE) && current !== IDLE) return IDLE;
  const others = actions.filter((action) => action !== current && action !== IDLE);
  const pool = others.length > 0 ? others : actions;
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]!;
}

/** "FLICKER is dance.": what the pet shows on hover. An action's underscores read as spaces. */
export const petCaption = (pet: string, action: string): string =>
  `${pet.toUpperCase()} is ${action.replaceAll('_', ' ')}.`;

/** How long the action just picked lasts. */
export const actionLength = (random = Math.random): number =>
  ACTION_MS.min + Math.floor(random() * (ACTION_MS.max - ACTION_MS.min));
