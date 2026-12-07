/** Meaning, not color: every primitive maps a tone to its own classes. Only non-neutral tones draw the eye. */
export type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'info';

export const TONE_TEXT: Record<Tone, string> = {
  neutral: 'text-fg-muted',
  good: 'text-good',
  warn: 'text-warn',
  bad: 'text-bad',
  info: 'text-info',
};

export const TONE_BADGE: Record<Tone, string> = {
  neutral: 'text-fg-muted bg-fg-strong/[0.04] ring-fg-strong/10',
  good: 'text-good bg-good/10 ring-good/20',
  warn: 'text-warn bg-warn/10 ring-warn/20',
  bad: 'text-bad bg-bad/10 ring-bad/25',
  info: 'text-info bg-info/10 ring-info/25',
};

export const TONE_DOT: Record<Tone, string> = {
  neutral: 'bg-fg-faint',
  good: 'bg-good',
  warn: 'bg-warn',
  bad: 'bg-bad',
  info: 'bg-info',
};
