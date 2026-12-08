import { useEffect, useState } from 'react';
import type { PetFrames } from '@shared/domain';
import { sagelight } from '../../api';
import { actionLength, FRAME_MS, nextAction } from './behavior';

interface PetProps {
  id: string;
  /** Shown size in CSS pixels; the frames scale to it. */
  size: number;
}

/** A VPet playing one action at a time, picking another every so often. Clicking it makes it pick now. */
export function Pet({ id, size }: PetProps) {
  const [frames, setFrames] = useState<PetFrames | null>(null);
  const [action, setAction] = useState<string | null>(null);
  const [frame, setFrame] = useState(0);
  const [nudges, setNudges] = useState(0);

  useEffect(() => {
    // The top bar keys this by `id`, so a new pick mounts a fresh pet.
    let live = true;
    sagelight.pets.frames(id).then(
      (loaded) => {
        if (!live) return;
        setFrames(loaded);
        setAction(nextAction(Object.keys(loaded), null));
      },
      () => live && setFrames({}),
    );
    return () => {
      live = false;
    };
  }, [id]);

  // The action changes after a while, or at once when clicked.
  useEffect(() => {
    if (!frames || action === null) return;
    const timer = window.setTimeout(() => {
      setAction((now) => nextAction(Object.keys(frames), now));
      setFrame(0);
    }, actionLength());
    return () => window.clearTimeout(timer);
  }, [frames, action, nudges]);

  useEffect(() => {
    const timer = window.setInterval(() => setFrame((n) => n + 1), FRAME_MS);
    return () => window.clearInterval(timer);
  }, []);

  const shown = action === null ? undefined : frames?.[action];
  if (!shown || shown.length === 0) return null;
  const name = id.toUpperCase();
  const label = `${name}: ${action}`;
  return (
    <button
      type="button"
      aria-label={label}
      title={`${label}. Click to change what it does.`}
      onClick={() => {
        setAction((now) => nextAction(Object.keys(frames ?? {}), now));
        setFrame(0);
        setNudges((n) => n + 1);
      }}
      className="flex shrink-0 items-center justify-center rounded"
    >
      <img src={shown[frame % shown.length]} alt="" width={size} height={size} draggable={false} />
    </button>
  );
}
