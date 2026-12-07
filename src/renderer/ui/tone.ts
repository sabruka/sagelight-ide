/** Meaning, not color: every primitive maps a tone to its own classes. Only non-neutral tones draw the eye. */
export type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'info';

export const TONE_TEXT: Record<Tone, string> = {
  neutral: 'text-fg-muted',
  good: 'text-emerald-300',
  warn: 'text-amber-300',
  bad: 'text-rose-300',
  info: 'text-sage-300',
};

export const TONE_BADGE: Record<Tone, string> = {
  neutral: 'text-fg-muted bg-white/[0.04] ring-white/10',
  good: 'text-emerald-300 bg-emerald-400/10 ring-emerald-400/20',
  warn: 'text-amber-300 bg-amber-400/10 ring-amber-400/20',
  bad: 'text-rose-300 bg-rose-400/10 ring-rose-400/25',
  info: 'text-sage-300 bg-sage-400/10 ring-sage-400/25',
};

export const TONE_DOT: Record<Tone, string> = {
  neutral: 'bg-fg-faint',
  good: 'bg-emerald-400',
  warn: 'bg-amber-400',
  bad: 'bg-rose-400',
  info: 'bg-sage-400',
};
