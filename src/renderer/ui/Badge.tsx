import type { ReactNode } from 'react';
import { TONE_BADGE, type Tone } from './tone';

interface BadgeProps {
  tone?: Tone;
  /** Overrides the tone's colors, for registries that carry their own accent. */
  className?: string;
  title?: string;
  children: ReactNode;
}

export function Badge({ tone = 'neutral', className, title, children }: BadgeProps) {
  return (
    <span
      title={title}
      data-tone={className === undefined ? tone : undefined}
      className={`inline-flex h-[18px] shrink-0 items-center gap-1 rounded px-1.5 text-micro font-medium whitespace-nowrap ring-1 ring-inset ${className ?? TONE_BADGE[tone]}`}
    >
      {children}
    </span>
  );
}
