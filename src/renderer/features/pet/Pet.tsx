import { useEffect, useState } from 'react';
import { PET_NAMES, type PetId } from '@shared/pets';
import { PetSprite, useFrame } from './PetSprite';
import { SPRITES } from './sprites';

/** How long the pet plays after a click. */
const PLAY_MS = 2_400;

interface PetProps {
  id: PetId;
  /** Shown size in CSS pixels; the sprite scales to it. */
  size: number;
}

/** The picked pet idling in black and white. Clicking it makes it play for a moment. */
export function Pet({ id, size }: PetProps) {
  const frame = useFrame();
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => setPlaying(false), PLAY_MS);
    return () => window.clearTimeout(timer);
  }, [playing]);

  return (
    <button
      type="button"
      aria-label={PET_NAMES[id]}
      title={PET_NAMES[id]}
      onClick={() => setPlaying(true)}
      className="flex shrink-0 items-center justify-center rounded"
    >
      <PetSprite sprite={SPRITES[id][playing ? 'play' : 'idle'][frame]} size={size} />
    </button>
  );
}
