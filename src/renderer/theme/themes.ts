// The theme registry. A theme is two halves that share an id:
// - CSS: a block in theme/<id>.css that redefines the semantic tokens of index.css, under [data-theme='<id>'].
//   Hooks it may style: [data-surface='page' | 'chrome'] (the views; the top bar), [data-panel] (a card),
//   [data-screen] (a preview card's screen), and the font-display and font-brand roles.
// - This record: what Settings shows.

import type { ThemeId } from '@shared/domain';

export interface Theme {
  label: string;
  blurb: string;
}

export const THEMES: Record<ThemeId, Theme> = {
  default: {
    label: 'Default',
    blurb: 'Dense and calm. Dark slate with a sage accent.',
  },
  fantasy: {
    label: 'Fantasy',
    blurb: 'A bound tome. Tooled leather, gilt type, parchment pages and inks.',
  },
  future: {
    label: 'Future',
    blurb: 'A green phosphor terminal. Monospace, glow, scanlines.',
  },
  orchid: {
    label: 'Orchid',
    blurb: 'Purple and green, easy on the eyes. Aubergine, lavender type and a moss accent.',
  },
};
