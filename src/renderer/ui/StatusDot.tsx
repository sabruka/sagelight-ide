import { TONE_DOT, type Tone } from './tone';

export function StatusDot({ tone, pulse = false }: { tone: Tone; pulse?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`size-1.5 shrink-0 rounded-full ${TONE_DOT[tone]} ${pulse ? 'animate-pulse' : ''}`}
    />
  );
}
