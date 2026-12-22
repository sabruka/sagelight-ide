import { useEffect, useState } from 'react';
import { PET_NAMES, type PetId } from '@shared/pets';
import { useWorkspaceSnapshot } from '../workspace/workspace-store';
import { cornerPet } from './corner';
import { FRAME_MS, PetFigure } from './figures';

/** How long the pet plays after a click. */
const PLAY_MS = 2_400;

/** What the owner does in the window that counts as being there. */
const INPUTS = ['keydown', 'pointerdown', 'pointermove', 'wheel'] as const;

interface Tick {
  frame: 0 | 1;
  now: number;
  /** When the owner last did one of INPUTS, in epoch ms. */
  lastInputAt: number;
}

/**
 * The frame, the time and the owner's last input, all read when the frame flips, so the pet renders no more often than
 * it animates. An input only notes the time; the next flip sees it.
 */
function useTick(): Tick {
  const [tick, setTick] = useState<Tick>(() => ({ frame: 0, now: Date.now(), lastInputAt: Date.now() }));
  useEffect(() => {
    let lastInputAt = Date.now();
    const noteInput = () => {
      lastInputAt = Date.now();
    };
    for (const type of INPUTS) window.addEventListener(type, noteInput, { capture: true, passive: true });
    const timer = window.setInterval(
      () => setTick(({ frame }) => ({ frame: frame === 0 ? 1 : 0, now: Date.now(), lastInputAt })),
      FRAME_MS,
    );
    return () => {
      window.clearInterval(timer);
      for (const type of INPUTS) window.removeEventListener(type, noteInput, { capture: true });
    };
  }, []);
  return tick;
}

interface PetProps {
  id: PetId;
  /** Shown size in CSS pixels; the sprite scales to it. */
  size: number;
}

/**
 * The picked pet in greyscale, showing the general state of work (`cornerPet`): playing while an agent works, asleep
 * while the owner is away, else idle. Clicking it makes it play for a moment.
 */
export function Pet({ id, size }: PetProps) {
  const { frame, now, lastInputAt } = useTick();
  const { snapshot } = useWorkspaceSnapshot();
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => setPlaying(false), PLAY_MS);
    return () => window.clearTimeout(timer);
  }, [playing]);

  const agents = snapshot?.spaces.map((space) => space.agent) ?? [];
  const { pose, status } = cornerPet({ agents, lastInputAt, now, clicked: playing });
  const label = `${PET_NAMES[id]} · ${status}`;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-pose={pose}
      onClick={() => setPlaying(true)}
      className="flex shrink-0 items-center justify-center rounded"
    >
      <PetFigure pet={id} pose={pose} frame={frame} size={size} />
    </button>
  );
}
